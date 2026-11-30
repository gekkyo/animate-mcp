// @ts-check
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
import { MOTION_AUTHORING_JSFL } from "../tween/fixtures-jsfl.mjs";
import { FRAME_RATE, HEIGHT, WIDTH } from "./fixtures.mjs";
import { requireToolSuccess, shapeItems } from "./harness.mjs";
import { renderAndCompare } from "./player.mjs";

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

export const MASK_DOCUMENT_NAME = "lottie-mask-smoke";
/** Larger raw shape clipped by the mask window. */
export const MASKED_RECT = { left: 60, top: 60, right: 240, bottom: 240 };
/** Static mask rectangle (and the only region the masked shape may show through). */
export const MASK_RECT = { left: 100, top: 100, right: 180, bottom: 180 };
/** Solid fill of the masked shape; the published and Lottie pixel probes expect it at the window centre. */
const MASKED_COLOR = "#0000FF";

export const MASK_TWEEN_DOCUMENT_NAME = "lottie-mask-shape-tween-smoke";
/** Exported frames of the Shape-tween mask fixture. */
export const MASK_TWEEN_FRAMES = 12;
/** One static blue raw shape held behind the morphing mask window. */
export const MASK_TWEEN_MASKED_RECT = { left: 60, top: 60, right: 470, bottom: 320 };
/** First keyframe of the mask Shape span: the same rectangle shape as the static mask slice. */
export const MASK_TWEEN_START_RECT = { left: 100, top: 100, right: 260, bottom: 220 };
/**
 * Terminal keyframe of the mask Shape span: five authored vertices whose hull is the shape the
 * converted span must end on. Animate normalises authored vertices when the tween is created
 * (probe verification-runs/mask-shape-tween-probe-20261129T073420Z).
 * @type {PointPair[]}
 */
export const MASK_TWEEN_END_POINTS = [
    [200, 90],
    [420, 90],
    [420, 250],
    [200, 250],
    [150, 170],
];
/**
 * Probes measured from the real-Animate readback of
 * verification-runs/lottie-render-2026-11-29T08-07-20-857Z-45519: the start window reads
 * 100,100-260,220 and the terminal polygon's vertices are 150,90;420,90;420,250;200,250;150,170,
 * so 230,150 lies in both windows and 120,160 only in the start window.
 */
export const MASK_TWEEN_PROBES = { held: { x: 230, y: 150 }, startOnly: { x: 120, y: 160 } };

// Shared by both generated mask fixtures below: layer lookup, the one interior solid contour and its
// half-edge count. The real-Animate runs cited at the probe constants read them back.
const MASK_JSFL_HELPERS = `        // A filled Animate rectangle reads as an outer no-fill contour plus one interior solid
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
 * Builds the JSFL source for the Shape-tweened stage mask fixture: one static masked rectangle and
 * a mask layer whose span morphs from a rectangle into a five-vertex polygon, so the converted
 * mask contour changes its vertex count between frames (probe
 * verification-runs/mask-shape-tween-probe-20261129T073420Z).
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildShapeTweenMaskFixtureCode(pathURI) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected shape-tween mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var timeline = doc.getTimeline(), operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        /** Reads the hull of one element's solid interior contours.
         * A Shape-tween terminal keyframe reads several contours before conversion, so the authored
         * end shape is their solid hull rather than one contour.
         * @param element Drawn shape element.
         * @param label Failure label.
         * @returns Hull bounds, all-contour count, solid-contour count and solid vertex count.
         */
        function solidHullWithLabel(element, label) {
            var rawShape = element && (element.contours ? element : element.shape);
            if (!rawShape) throw new Error(label + " drew no shape");
            var left = null, top = null, right = null, bottom = null, solidContours = 0, vertices = 0;
            for (var contourIndex = 0; contourIndex < rawShape.contours.length; contourIndex++) {
                var contour = rawShape.contours[contourIndex];
                if (!contour.interior || !contour.fill || contour.fill.style !== "solid") continue;
                solidContours++;
                var edge = contour.getHalfEdge(), firstId = edge && edge.id, guard = 0;
                while (edge && guard++ < 128) {
                    var vertex = edge.getVertex();
                    vertices++;
                    if (left === null || vertex.x < left) left = vertex.x;
                    if (top === null || vertex.y < top) top = vertex.y;
                    if (right === null || vertex.x > right) right = vertex.x;
                    if (bottom === null || vertex.y > bottom) bottom = vertex.y;
                    edge = edge.getNext();
                    if (edge && String(edge.id) === String(firstId)) break;
                }
                if (!edge || String(edge.id) !== String(firstId)) throw new Error(label + " solid contour did not close");
            }
            if (!solidContours) throw new Error(label + " has no solid contour");
            return { left: left, top: top, right: right, bottom: bottom,
                contours: rawShape.contours.length, solidContours: solidContours, vertices: vertices };
        }
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10), LAST = ${MASK_TWEEN_FRAMES - 1};
        /** Reads the post-restore fixture rows; the caller runs it after the toolbar restore.
         * @returns Tab-delimited layer, tween, mask and masked rows.
         */
        var readFixtureRows = function () {
            var rows = [], layerNames = ["mask_layer", "masked_layer"], indices = [];
            for (var nameIndex = 0; nameIndex < layerNames.length; nameIndex++) {
                var layerName = layerNames[nameIndex], index = findLayer(layerName);
                var layer = index < 0 ? null : timeline.layers[index];
                if (!layer) throw new Error("fixture layer missing: " + layerName);
                indices[nameIndex] = index;
                var parentName = "";
                try {
                    parentName = layer.parentLayer ? String(layer.parentLayer.name) : "";
                } catch (parentError) {
                    parentName = "unreadable";
                }
                rows.push(["layer", index, layerName, String(layer.layerType), parentName,
                    layer.frames[0].elements.length, String(layer.frames.length)].join(TAB));
            }
            var maskIndex = indices[0], startElement = timeline.layers[maskIndex].frames[0].elements[0];
            var startBounds = shapeBounds("mask start shape", startElement);
            var startContour = solidContour(startElement, "mask start shape");
            rows.push(["mask-start", startBounds.left, startBounds.top, startBounds.right, startBounds.bottom,
                edgeCount(startContour, "mask start shape"), String(startContour.fill.style),
                String(startContour.fill.color)].join(TAB));
            var endHull = solidHullWithLabel(timeline.layers[maskIndex].frames[LAST].elements[0], "mask end shape");
            rows.push(["mask-end", endHull.contours, endHull.solidContours, endHull.vertices,
                endHull.left, endHull.top, endHull.right, endHull.bottom].join(TAB));
            /** Reads one mask-layer frame record.
             * @param frameIndex Zero-based frame.
             * @returns Nothing.
             */
            function pushTweenRow(frameIndex) {
                var frame = timeline.layers[maskIndex].frames[frameIndex];
                var element = frame && frame.elements ? frame.elements[0] : null;
                var matrix = element && element.matrix ? element.matrix : null;
                rows.push(["tween", frameIndex, String(frame.startFrame), String(frame.duration),
                    String(frame.tweenType || "none"), String(frame.elements ? frame.elements.length : 0),
                    matrix ? [matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty].join(",") : ""].join(TAB));
            }
            pushTweenRow(0);
            pushTweenRow(${Math.floor(MASK_TWEEN_FRAMES / 2)});
            pushTweenRow(LAST);
            var maskedIndex = indices[1], maskedFrames = [0, LAST];
            for (var maskedNo = 0; maskedNo < maskedFrames.length; maskedNo++) {
                var heldFrame = timeline.layers[maskedIndex].frames[maskedFrames[maskedNo]];
                var heldElement = heldFrame && heldFrame.elements ? heldFrame.elements[0] : null;
                if (!heldElement) throw new Error("masked layer frame " + maskedFrames[maskedNo] + " has no element");
                var heldLabel = "masked frame " + maskedFrames[maskedNo];
                var heldBounds = shapeBounds(heldLabel, heldElement);
                var heldContour = solidContour(heldElement, heldLabel);
                rows.push(["masked", maskedFrames[maskedNo], heldBounds.left, heldBounds.top, heldBounds.right,
                    heldBounds.bottom, edgeCount(heldContour, heldLabel), String(heldContour.fill.style),
                    String(heldContour.fill.color)].join(TAB));
            }
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
            timeline.layers[0].name = "masked_layer";
            // Toolbar fill acts on the current selection (docs/animate-quirks.md); clear it first.
            doc.selectNone();
            fill.style = "solid";
            fill.color = "${MASKED_COLOR}";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            doc.addNewRectangle(${JSON.stringify(MASK_TWEEN_MASKED_RECT)}, 0, false, true);
            var maskedElement = timeline.layers[0].frames[0].elements[0];
            assertNoStroke("masked shape", maskedElement);
            if (!sameRect(shapeBounds("masked shape", maskedElement), ${JSON.stringify(MASK_TWEEN_MASKED_RECT)}, 0.01)) {
                throw new Error("masked shape bounds differ from the authored rectangle");
            }
            timeline.insertFrames(LAST, false, 0);
            // Animate the pair over the whole exported range; the masked layer holds its rectangle.
            timeline.addNewLayer("mask_layer", "mask", true);
            var maskLayerIndex = findLayer("mask_layer");
            if (maskLayerIndex < 0) throw new Error("mask layer was not inserted");
            // Animate does not mark the layer below a new mask as masked; set and read it back here.
            timeline.layers[findLayer("masked_layer")].layerType = "masked";
            timeline.currentLayer = maskLayerIndex;
            timeline.currentFrame = 0;
            doc.selectNone();
            fill.color = "#00FF00";
            doc.setCustomFill(fill);
            doc.addNewRectangle(${JSON.stringify(MASK_TWEEN_START_RECT)}, 0, false, true);
            var maskStartElement = timeline.layers[maskLayerIndex].frames[0].elements[0];
            assertNoStroke("mask start shape", maskStartElement);
            if (!sameRect(shapeBounds("mask start shape", maskStartElement), ${JSON.stringify(MASK_TWEEN_START_RECT)}, 0.01)) {
                throw new Error("mask start shape bounds differ from the authored rectangle");
            }
            var maskFrameCount = timeline.layers[maskLayerIndex].frames.length;
            if (maskFrameCount < LAST + 1) {
                timeline.insertFrames(LAST + 1 - maskFrameCount, false, maskFrameCount - 1);
            }
            timeline.currentFrame = LAST;
            timeline.insertKeyframe(LAST);
            // insertKeyframe copies the start rectangle: replace it with the authored end polygon.
            var copied = timeline.layers[maskLayerIndex].frames[LAST].elements[0];
            doc.selectNone();
            doc.selection = [copied];
            doc.deleteSelection();
            var endPoints = ${JSON.stringify(MASK_TWEEN_END_POINTS)};
            var endPath = fl.drawingLayer.newPath();
            for (var pointIndex = 0; pointIndex < endPoints.length; pointIndex++) {
                endPath.addPoint(endPoints[pointIndex][0], endPoints[pointIndex][1]);
            }
            endPath.close();
            endPath.makeShape(false, true);
            doc.selectNone();
            // Setting the start keyframe's tweenType creates the Shape span (docs/animate-quirks.md).
            timeline.layers[maskLayerIndex].frames[0].tweenType = "shape";
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
                // setCustomFill/setCustomStroke act on the current selection (docs/animate-quirks.md).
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
        doc.selection = [timeline.layers[maskedIndex].frames[0].elements[0]];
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
async function createStaticMaskFixture(runValue, pathURI, withTween = false) {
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
function rowRectAt(row, offset) {
    return {
        left: Number(row[offset]),
        top: Number(row[offset + 1]),
        right: Number(row[offset + 2]),
        bottom: Number(row[offset + 3]),
    };
}

/**
 * Reads the hull of a list of authored points.
 * @param {PointPair[]} points Point list.
 * @returns {Rect} Rectangle with numeric edges.
 */
function pointsRect(points) {
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/**
 * Asserts the Shape-tween mask fixture readback: the mask layer's span, the identity matrix that
 * keeps its contours in stage coordinates, the terminal keyframe's solid hull and the masked
 * layer's held rectangle.
 * @param {string} readback Tab-delimited fixture readback rows.
 */
export function assertShapeTweenMaskReadback(readback) {
    const byTag = readbackRows(readback);
    const layers = byTag("layer");
    const maskLayer = layers.find((row) => row[2] === "mask_layer");
    const maskedLayer = layers.find((row) => row[2] === "masked_layer");
    assert.ok(maskLayer && maskedLayer, "both shape-tween mask layers are readable");
    assert.equal(
        Number(maskedLayer?.[1]),
        Number(maskLayer?.[1]) + 1,
        "the masked layer sits directly below the mask layer",
    );
    assert.equal(maskLayer?.[3], "mask", "Animate reads the mask layer type");
    assert.equal(maskedLayer?.[3], "masked", "Animate reads the masked layer type");
    assert.equal(maskLayer?.[4], "", "the mask layer has no parent");
    assert.equal(maskedLayer?.[4], "mask_layer", "Animate reports masked_layer.parentLayer.name as mask_layer");
    assert.equal(maskLayer?.[6], String(MASK_TWEEN_FRAMES), "the mask layer holds every exported frame");
    assert.equal(maskedLayer?.[6], String(MASK_TWEEN_FRAMES), "the masked layer holds every exported frame");

    const start = byTag("mask-start")[0];
    assert.ok(start, "the mask span's start keyframe reads back");
    assert.ok(
        sameRect(rowRectAt(start, 1), MASK_TWEEN_START_RECT, 0.01),
        `mask start bounds read back as ${JSON.stringify(rowRectAt(start, 1))}`,
    );
    assert.equal(start[5], "4", "the mask span starts as one closed rectangle");
    assert.equal(start[6], "solid", "the mask start fill is solid");
    assert.equal(start[7]?.toLowerCase(), "#00ff00", "the mask keeps its authored fill after the toolbar restore");

    const end = byTag("mask-end")[0];
    assert.ok(end, "the mask span's terminal keyframe reads back");
    assert.ok(
        sameRect(rowRectAt(end, 4), pointsRect(MASK_TWEEN_END_POINTS), 1),
        `mask end solid hull reads back as ${JSON.stringify(rowRectAt(end, 4))}`,
    );
    assert.ok(Number(end[2]) >= 1, "the terminal keyframe holds a solid contour");
    assert.ok(
        !sameRect(rowRectAt(end, 4), MASK_TWEEN_START_RECT, 1),
        "the Shape span changes the mask away from the start rectangle",
    );

    const tweens = byTag("tween");
    const spanStart = tweens.find((row) => row[1] === "0");
    const spanMiddle = tweens.find((row) => row[1] === String(Math.floor(MASK_TWEEN_FRAMES / 2)));
    const spanEnd = tweens.find((row) => row[1] === String(MASK_TWEEN_FRAMES - 1));
    assert.ok(spanStart && spanMiddle && spanEnd, "the mask span reads back at its start, middle and end frames");
    assert.equal(spanStart[2], "0", "the mask Shape span starts at frame 0");
    assert.equal(spanStart[3], String(MASK_TWEEN_FRAMES - 1), "the span covers every exported frame");
    assert.equal(spanStart[4], "shape", "Animate reads the mask span as a Shape tween");
    assert.equal(spanMiddle[2], "0", "a middle span frame keeps the span's start frame");
    assert.equal(spanMiddle[4], "shape", "a middle span frame still reads the Shape tween");
    assert.equal(spanEnd[2], String(MASK_TWEEN_FRAMES - 1), "the terminal keyframe starts on the last frame");
    assert.equal(spanEnd[4], "none", "the terminal keyframe is not tweened");
    for (const row of [spanStart, spanMiddle, spanEnd]) {
        // The exported K rows carry raw contour points, so the element matrix must stay the identity.
        assert.equal(row[6], "1,0,0,1,0,0", `mask frame ${row[1]} keeps the identity matrix`);
    }

    const masked0 = byTag("masked").find((row) => row[1] === "0");
    const maskedEnd = byTag("masked").find((row) => row[1] === String(MASK_TWEEN_FRAMES - 1));
    assert.ok(masked0 && maskedEnd, "the masked layer reads back on the first and last frame");
    assert.ok(
        sameRect(rowRectAt(masked0, 2), MASK_TWEEN_MASKED_RECT, 0.01),
        `masked bounds read back as ${JSON.stringify(rowRectAt(masked0, 2))}`,
    );
    assert.equal(masked0[6], "4", "the masked shape is one closed rectangle");
    assert.ok(sameRect(rowRectAt(masked0, 2), rowRectAt(maskedEnd, 2), 0.01), "the masked shape is held unchanged");
    assert.equal(
        masked0[8]?.toLowerCase(),
        MASKED_COLOR.toLowerCase(),
        "the masked shape keeps its authored fill after the toolbar restore",
    );
}

/**
 * Asserts one decoded Shape-tween mask frame: the held masked pixel shows through on every frame,
 * a pixel only the start window covers is clipped from the terminal frame on, and the masked shape
 * never shows outside the mask. The probe pixels come from the real-Animate readback cited at
 * MASK_TWEEN_PROBES (run verification-runs/lottie-render-2026-11-29T08-07-20-857Z-45519).
 * @param {import("pngjs").PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
 * @param {number} frameIndex Zero-based frame the capture shows.
 */
export function assertShapeTweenMaskPng(png, label, frameIndex) {
    const { rgb } = whiteForeground(png);
    const keep = [255, 255, 255];
    assert.deepEqual(
        compositedPixelAt(rgb, png.width, MASK_TWEEN_PROBES.held.x, MASK_TWEEN_PROBES.held.y),
        [0, 0, 255],
        `${label} shows the masked fill at ${MASK_TWEEN_PROBES.held.x},${MASK_TWEEN_PROBES.held.y}`,
    );
    const startOnly = compositedPixelAt(rgb, png.width, MASK_TWEEN_PROBES.startOnly.x, MASK_TWEEN_PROBES.startOnly.y);
    if (frameIndex === 0) {
        assert.deepEqual(startOnly, [0, 0, 255], `${label} shows the masked fill inside the start window`);
    } else if (frameIndex === MASK_TWEEN_FRAMES - 1) {
        assert.deepEqual(
            startOnly,
            keep,
            `${label} clips the masked fill where the morphed window no longer covers it`,
        );
    } else {
        throw new Error("the Shape-tween mask pixel probe supports the first and last frame only");
    }
    for (const [x, y] of [
        [MASK_TWEEN_MASKED_RECT.left + 10, MASK_TWEEN_MASKED_RECT.top + 10],
        [WIDTH - 10, HEIGHT - 10],
    ]) {
        assert.deepEqual(compositedPixelAt(rgb, png.width, x, y), keep, `${label} clips the masked shape at ${x},${y}`);
    }
}

/**
 * Asserts the exported Shape-tweened mask: one hold key per exported frame, every key padded to one
 * vertex count (lottie-web fixes an animated path's length from the first key), and the authored
 * start/terminal hulls.
 * @param {LottieAnimation} animation Exported Lottie JSON.
 * @returns {{ vertexCounts: number[], bounds: Rect[] }} Measured per-frame mask bounds and vertex counts.
 */
export function assertShapeTweenMaskJson(animation) {
    assert.equal(animation.layers.length, 1, "the mask layer emits no drawable layer");
    const shapeLayer = animation.layers[0];
    assert.equal(shapeLayer.hasMask, true, "the masked layer carries hasMask");
    assert.equal(shapeLayer.masksProperties?.length, 1, "the masked layer carries one mask");
    const property = shapeLayer.masksProperties[0];
    assert.equal(property.inv, false, "the mask is not inverted");
    assert.equal(property.mode, "a", "the mask is an additive mask");
    assert.equal(property.pt.a, 1, "a Shape-tweened mask writes an animated path");
    const keys = /** @type {PathKey[]} */ (property.pt.k);
    assert.equal(keys.length, MASK_TWEEN_FRAMES + 1, "one hold key per exported frame plus the terminal key");
    const frameKeys = keys.slice(0, MASK_TWEEN_FRAMES);
    assert.deepEqual(
        frameKeys.map((key) => key.t),
        Array.from({ length: MASK_TWEEN_FRAMES }, (_, frame) => frame),
        "the mask keys name every exported frame",
    );
    assert.ok(
        frameKeys.every((key) => key.h === 1),
        "every per-frame mask key holds instead of interpolating",
    );
    assert.equal(keys[MASK_TWEEN_FRAMES].t, MASK_TWEEN_FRAMES, "the terminal key sits past the last frame");
    const vertexCounts = keys.map((key) => key.s[0].v.length);
    assert.equal(new Set(vertexCounts).size, 1, `every mask key shares one vertex count: ${vertexCounts.join(",")}`);
    assert.ok(vertexCounts[0] > 4, `the span keeps an intermediate contour's vertices, got ${vertexCounts[0]}`);
    const bounds = frameKeys.map((key) => pathBounds(key.s[0]));
    assert.ok(
        sameRect(bounds[0], MASK_TWEEN_START_RECT, 1),
        `mask frame 0 is the start window: ${JSON.stringify(bounds[0])}`,
    );
    assert.ok(
        sameRect(bounds[MASK_TWEEN_FRAMES - 1], pointsRect(MASK_TWEEN_END_POINTS), 1),
        `mask frame ${MASK_TWEEN_FRAMES - 1} is the terminal polygon: ${JSON.stringify(bounds[MASK_TWEEN_FRAMES - 1])}`,
    );
    const middleBounds = bounds[Math.floor(MASK_TWEEN_FRAMES / 2)];
    assert.ok(
        !sameRect(middleBounds, bounds[0], 1) && !sameRect(middleBounds, bounds[MASK_TWEEN_FRAMES - 1], 1),
        `a middle mask frame is its own contour: ${JSON.stringify(middleBounds)}`,
    );
    const content = /** @type {ShapeItem[]} */ (shapeItems(shapeLayer)).find(({ ty }) => ty === "sh");
    assert.ok(content, "the masked layer keeps its contour");
    const contentPath = content.ks.a === 0 ? content.ks.k : content.ks.k[0].s[0];
    assert.ok(
        sameRect(pathBounds(contentPath), MASK_TWEEN_MASKED_RECT, 1),
        "the masked contour matches its authored rectangle",
    );
    return { vertexCounts, bounds };
}

/**
 * Runs the Shape-tween mask fixture builder in Animate.
 * @param {RunValue} runValue Runs fixture JSFL and returns its result.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {Promise<string>} Tab-delimited readback rows.
 */
async function createShapeTweenMaskFixture(runValue, pathURI) {
    return String(await runValue(buildShapeTweenMaskFixtureCode(pathURI), "create shape-tween stage mask fixture"));
}

/**
 * Saves the exact mask document so Animate's dirty flag clears.
 * @param {RunValue} runValue Runs fixture JSFL and returns its result.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {Promise<void>} Resolves when Animate confirms the save.
 */
async function saveMaskDocument(runValue, pathURI) {
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected mask document"); if (fl.saveDocument(doc) !== true) throw new Error("fl.saveDocument returned false"); return doc.isModified(); })()`;
    assert.equal(await runValue(code, "save static mask fixture"), false, "saved mask fixture is no longer modified");
}

/**
 * Indexes tagged readback rows.
 * @param {string} readback Raw tab-delimited readback.
 * @returns {(tag: string) => string[][]} Rows grouped by tag.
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
 * @param {string[]} row Tagged bounds row.
 * @returns {Rect} Rectangle with numeric edges.
 */
function rowRect(row) {
    return { left: Number(row[2]), top: Number(row[3]), right: Number(row[4]), bottom: Number(row[5]) };
}

/**
 * Reads the stage bounds from one tween-frame row:
 * tag, layer, frame, x, y, matrix a/b/c/d/tx/ty, then stage left/top/right/bottom.
 * @param {string[]} row Tagged tween-frame row.
 * @returns {Rect} Rectangle with numeric edges.
 */
function tweenFrameRect(row) {
    return { left: Number(row[11]), top: Number(row[12]), right: Number(row[13]), bottom: Number(row[14]) };
}

/**
 * Compares the exported tween movement with the fixture readback in the same stage coordinates.
 * @param {Rect} readback0 Fixture bounds at frame 0.
 * @param {Rect} readback1 Fixture bounds at frame 1.
 * @param {Rect} exported0 Exported path bounds at frame 0.
 * @param {Rect} exported1 Exported path bounds at frame 1.
 * @param {number} [tolerance] Allowed absolute difference in pixels.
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
    for (const [frame, actual, expected] of /** @type {Array<[number, Rect, Rect]>} */ ([
        [0, exported0, readback0],
        [1, exported1, readback1],
    ])) {
        for (const edge of /** @type {Array<keyof Rect>} */ (["left", "top", "right", "bottom"])) {
            assert.ok(
                Math.abs(actual[edge] - expected[edge]) <= tolerance,
                `exported tween frame ${frame} ${edge} ${actual[edge]} matches fixture readback ${expected[edge]}`,
            );
        }
    }
}

/**
 * Compares two rectangles with a tolerance.
 * @param {Rect} actual Actual rectangle.
 * @param {Rect} expected Expected rectangle.
 * @param {number} tolerance Allowed absolute difference per edge.
 * @returns {boolean} True when every edge matches.
 */
function sameRect(actual, expected, tolerance) {
    return /** @type {Array<keyof Rect>} */ (["left", "top", "right", "bottom"]).every(
        (edge) => Math.abs(actual[edge] - expected[edge]) <= tolerance,
    );
}

/**
 * Reads the bounds of one Lottie path.
 * @param {Path} path Lottie path `{v,i,o}` value.
 * @returns {Rect} Rectangle with numeric edges.
 */
function pathBounds(path) {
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
function compositedPixelAt(rgb, width, x, y) {
    const offset = (width * y + x) * 3;
    return [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
}

/**
 * Asserts one decoded frame clips the masked shape to the mask window after compositing its alpha
 * over white, matching compareLottieFrames. A point inside the masked shape but outside the window
 * must be white, so a blue leak fails; a transparent published-canvas background passes.
 * @param {import("pngjs").PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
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
 * @param {string} imagePath Captured PNG path.
 * @param {string} label Capture label used in failures.
 * @returns {Promise<void>} Resolves when every probe pixel matches.
 */
async function assertMaskPixels(imagePath, label) {
    assertMaskPixelsPng(PNG.sync.read(await readFile(imagePath)), label);
}

/**
 * Reactivates the main Lottie document after the disposable mask document, so a later section's
 * active-document tool (export_lottie) cannot act on the mask fixture.
 * @param {RunValue} runValue Runs fixture JSFL and returns its result.
 * @param {string | undefined} pathURI Exact main Lottie document URI.
 * @returns {Promise<void>} Resolves when Animate confirms the main document is active.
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
 * Builds a second disposable Canvas document with the same mask pair plus a Classic tween
 * authored with `timeline.createMotionTween` above it. Animate reports that span's
 * `frame.tweenType` as "motion"; the exporter diagnoses it as `tween-baked/classic`. The tween
 * makes export_lottie take the disposable copy; this asserts the pair survives that copy.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the copy-path case is recorded.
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
    /** @type {ExportResult} */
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
    const animation = /** @type {LottieAnimation} */ (JSON.parse(await readFile(exported.path, "utf8")));
    const maskedLayers = animation.layers.filter((layer) => layer.hasMask === true);
    assert.equal(maskedLayers.length, 1, "the masked layer keeps hasMask through the copy");
    assert.equal(maskedLayers[0].masksProperties?.length, 1, "the masked layer keeps one mask through the copy");
    assert.ok(animation.layers.length >= 2, "the Classic tween layer exports alongside the masked layer");
    // The tween conversion/movement proves the copy path ran; the mask is still present on its layer.
    const movingLayer = animation.layers.find((layer) => {
        const contour = /** @type {ShapeItem[]} */ (shapeItems(layer)).find((item) => item.ty === "sh");
        if (!contour || contour.ks.a !== 1) {
            return false;
        }
        const keys = contour.ks.k;
        return keys.length > 1 && Math.abs(keys[keys.length - 1].s[0].v[0][0] - keys[0].s[0].v[0][0]) > 0.5;
    });
    assert.ok(movingLayer, "the Classic tween layer exports a moving contour through the copy");
    const movingContour = /** @type {ShapeItem[]} */ (shapeItems(movingLayer)).find((item) => item.ty === "sh");
    assert.ok(movingContour, "the moving Classic tween layer keeps its contour");
    const movingKeys = /** @type {PathKey[]} */ (movingContour.ks.k);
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
 * Builds a disposable Canvas document with a Shape-tweened stage mask, asserts its Animate
 * readback, exports it, checks the animated mask JSON, publishes it and compares the published
 * clip with lottie-web on every frame (the intermediate ones included).
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the Shape-tween mask case is recorded.
 */
async function runMaskShapeTweenCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const tweenDir = join(maskDir, "shape-tween");
    await Promise.all([
        mkdir(join(tweenDir, "lottie"), { recursive: true }),
        mkdir(join(tweenDir, "lottie-png"), { recursive: true }),
        mkdir(join(tweenDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(tweenDir, `${MASK_TWEEN_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = await createShapeTweenMaskFixture(runValue, document.pathURI);
    await writeFile(join(tweenDir, "fixture-readback.tsv"), `${readback}\n`);
    assertShapeTweenMaskReadback(readback);

    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(tweenDir, "lottie") }),
        "export_lottie shape-tween stage mask",
    );
    assert.equal(exported.frameCount, MASK_TWEEN_FRAMES, "the Shape-tween mask fixture exports every frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported Shape-tween mask reports no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    const mask = assertShapeTweenMaskJson(animation);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);

    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas shape-tween mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(tweenDir, `${MASK_TWEEN_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        tweenDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_TWEEN_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: tweenDir,
            renderedDir: join(tweenDir, "lottie-png"),
            differenceDir: join(tweenDir, "difference-png"),
            logPath,
            frameCount: MASK_TWEEN_FRAMES,
        },
    );
    for (const frame of [0, MASK_TWEEN_FRAMES - 1]) {
        await assertShapeTweenMaskPng(
            PNG.sync.read(await readFile(capture.framePaths[frame])),
            `the published Canvas movie (frame ${frame})`,
            frame,
        );
        await assertShapeTweenMaskPng(
            PNG.sync.read(await readFile(join(tweenDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`))),
            `the lottie-web render (frame ${frame})`,
            frame,
        );
    }
    await writeFile(
        join(tweenDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                mask: { vertexCounts: mask.vertexCounts, bounds: mask.bounds },
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(
        `Shape-tween stage mask read back, exported and compared on ${MASK_TWEEN_FRAMES} frames (${tweenDir}).`,
    );
}

export const MASK_INSTANCE_DOCUMENT_NAME = "lottie-mask-instance-smoke";
/** Exported frames of the Classic-tweened Graphic-instance mask fixture. */
export const MASK_INSTANCE_FRAMES = 12;
/** Static blue raw shape behind the eased scale/rotation/skew mask window. */
export const MASK_INSTANCE_TURN_MASKED_RECT = { left: 60, top: 210, right: 470, bottom: 380 };
/** The mask symbol's one local shape rectangle (probe verification-runs/mask-instance-probe-20261129T090101Z-props). */
export const MASK_INSTANCE_SYMBOL_RECT = { left: 0, top: 0, right: 80, bottom: 60 };

/**
 * Builds one Classic-tweened Graphic-instance mask fixture: one mask layer over one static blue
 * raw-shape layer. The mask's span eases a scale/rotation/skew pose and also translates, so the
 * exported per-frame K rows carry the composed matrix; this fixture holds one pair on purpose.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildInstanceMaskFixtureCode(pathURI) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected instance mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var timeline = doc.getTimeline(), operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10), LAST = ${MASK_INSTANCE_FRAMES - 1};
        var SYMBOL = ${JSON.stringify(MASK_INSTANCE_SYMBOL_RECT)};
        var SYMBOL_NAME = "mask_sym";
        /** Draws one blue raw shape held behind a mask window.
         * @param rect Authored rectangle.
         * @returns Nothing.
         */
        function drawMasked(rect) {
            doc.selectNone();
            fill.style = "solid";
            fill.color = "${MASKED_COLOR}";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            doc.addNewRectangle(rect, 0, false, true);
        }
        /** Extends one stage layer to the exported frame count.
         * @param layerName Layer name.
         * @returns Nothing.
         */
        function holdLayer(layerName) {
            var live = doc.getTimeline(), index = findLayer(layerName);
            var frames = live.layers[index].frames.length;
            live.currentLayer = index;
            if (frames < LAST + 1) live.insertFrames(LAST + 1 - frames, false, 0);
        }
        /** Places the shared Graphic instance on a new mask layer above one masked layer.
         * @param maskedName Masked layer name.
         * @param maskName Mask layer name.
         * @param x Stage x of the symbol origin.
         * @param y Stage y of the symbol origin.
         * @returns Zero-based mask layer index.
         */
        function addMaskPair(maskedName, maskName, x, y) {
            var live = doc.getTimeline();
            live.currentLayer = findLayer(maskedName);
            live.currentFrame = 0;
            live.addNewLayer(maskName, "mask", true);
            var maskIndex = findLayer(maskName);
            if (maskIndex < 0) throw new Error("mask layer was not inserted: " + maskName);
            live.layers[findLayer(maskedName)].layerType = "masked";
            live.currentLayer = maskIndex;
            live.currentFrame = 0;
            doc.selectNone();
            if (!doc.library.addItemToDocument({ x: x, y: y }, SYMBOL_NAME)) {
                throw new Error("could not place " + SYMBOL_NAME);
            }
            var maskElement = live.layers[maskIndex].frames[0].elements[0];
            if (!maskElement || maskElement.instanceType !== "symbol") throw new Error(maskName + " holds no instance");
            // addItemToDocument offsets by content bounds, so the authored x/y makes the pose deterministic.
            maskElement.x = x;
            maskElement.y = y;
            holdLayer(maskName);
            return maskIndex;
        }
        /** Reads the start and terminal pose of one mask layer into readback rows.
         * @param rows Row list to append to.
         * @param stage Active stage timeline.
         * @param maskName Mask layer name.
         * @returns Nothing.
         */
        function pushPoseRows(rows, stage, maskName) {
            var maskIndex = findLayer(maskName), frameIndexes = [0, LAST];
            for (var frameNo = 0; frameNo < frameIndexes.length; frameNo++) {
                var frameIndex = frameIndexes[frameNo];
                stage.currentFrame = frameIndex;
                var frame = stage.layers[maskIndex].frames[frameIndex];
                var element = frame.elements[0], matrix = element.matrix;
                rows.push(["pose", maskName, frameIndex,
                    [matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty].join(","),
                    String(frame.tweenType || "none"), String(frame.tweenEasing),
                    String(element.scaleX), String(element.scaleY), String(element.rotation),
                    String(element.skewX), String(element.skewY)].join(TAB));
            }
        }
        /** Reads the post-restore fixture rows; the caller runs it after the toolbar restore.
         * @returns Tab-delimited layer, pose, symbol and masked rows.
         */
        var readFixtureRows = function () {
            var stage = doc.getTimeline(), rows = [], pairs = [["mask_turn", "masked_turn"]];
            for (var pairIndex = 0; pairIndex < pairs.length; pairIndex++) {
                var maskName = pairs[pairIndex][0], maskedName = pairs[pairIndex][1];
                var maskIndex = findLayer(maskName), maskedIndex = findLayer(maskedName);
                if (maskIndex < 0 || maskedIndex < 0) throw new Error("fixture pair missing: " + maskName);
                var maskLayer = stage.layers[maskIndex], maskedLayer = stage.layers[maskedIndex];
                var parentName = "";
                try {
                    parentName = maskedLayer.parentLayer ? String(maskedLayer.parentLayer.name) : "";
                } catch (parentError) {
                    parentName = "unreadable";
                }
                rows.push(["layer", maskIndex, maskName, String(maskLayer.layerType), "",
                    maskLayer.frames[0].elements.length, String(maskLayer.frames.length)].join(TAB));
                rows.push(["layer", maskedIndex, maskedName, String(maskedLayer.layerType), parentName,
                    maskedLayer.frames[0].elements.length, String(maskedLayer.frames.length)].join(TAB));
                var maskedElement = maskedLayer.frames[0].elements[0];
                var maskedBounds = shapeBounds(maskedName, maskedElement);
                var maskedContour = solidContour(maskedElement, maskedName);
                rows.push(["masked", maskedName, maskedBounds.left, maskedBounds.top, maskedBounds.right,
                    maskedBounds.bottom, edgeCount(maskedContour, maskedName), String(maskedContour.fill.style),
                    String(maskedContour.fill.color)].join(TAB));
                pushPoseRows(rows, stage, maskName);
            }
            stage.currentFrame = 0;
            // Reading the instance's Library timeline is read-only (probe mask-instance-library-read).
            var symbolItem = stage.layers[findLayer("mask_turn")].frames[0].elements[0].libraryItem;
            var inner = symbolItem.timeline, innerElement = inner.layers[0].frames[0].elements[0];
            var symbolBounds = shapeBounds("mask symbol", innerElement);
            var symbolContour = solidContour(innerElement, "mask symbol");
            rows.push(["symbol", symbolBounds.left, symbolBounds.top, symbolBounds.right, symbolBounds.bottom,
                edgeCount(symbolContour, "mask symbol"), String(symbolContour.fill.style),
                String(symbolContour.fill.color), String(inner.frameCount), String(symbolItem.itemType)].join(TAB));
            // The pixel probes composite over white, so the stage background must read back white.
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
            timeline.layers[0].name = "masked_turn";
            var turnMasked = ${JSON.stringify(MASK_INSTANCE_TURN_MASKED_RECT)};
            drawMasked(turnMasked);
            var turnMaskedElement = timeline.layers[0].frames[0].elements[0];
            assertNoStroke("masked_turn shape", turnMaskedElement);
            if (!sameRect(shapeBounds("masked_turn shape", turnMaskedElement), turnMasked, 0.01)) {
                throw new Error("masked_turn bounds differ from the authored rectangle");
            }
            holdLayer("masked_turn");
            // The mask symbol is one frame holding one fill-only raw rectangle; the exporter rejects
            // anything else (verification-runs/mask-instance-probe-20261129T090101Z-props).
            if (!doc.library.addNewItem("graphic", SYMBOL_NAME)) throw new Error("could not add " + SYMBOL_NAME);
            doc.library.editItem(SYMBOL_NAME);
            var symbolTimeline = doc.getTimeline();
            symbolTimeline.currentFrame = 0;
            symbolTimeline.currentLayer = 0;
            doc.selectNone();
            fill.style = "solid";
            fill.color = "#00FF00";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            doc.addNewRectangle(SYMBOL, 0, false, true);
            var symbolElement = symbolTimeline.layers[0].frames[0].elements[0];
            assertNoStroke("mask symbol shape", symbolElement);
            if (!sameRect(shapeBounds("mask symbol shape", symbolElement), SYMBOL, 0.01)) {
                throw new Error("mask symbol bounds differ from the authored rectangle");
            }
            doc.exitEditMode();
            timeline = doc.getTimeline();
            var turnMaskIndex = addMaskPair("masked_turn", "mask_turn", 220, 240);
            timeline = doc.getTimeline();
            timeline.currentLayer = turnMaskIndex;
            timeline.currentFrame = LAST;
            timeline.insertKeyframe(LAST);
            var turnEnd = timeline.layers[turnMaskIndex].frames[LAST].elements[0];
            turnEnd.x = 250;
            turnEnd.y = 260;
            // Assign rotation before skew: a later rotation write replaces the skew (docs/animate-quirks.md).
            turnEnd.scaleX = 0.7;
            turnEnd.scaleY = 0.6;
            turnEnd.rotation = 25;
            turnEnd.skewX = 12;
            timeline.currentLayer = turnMaskIndex;
            timeline.currentFrame = 0;
            timeline.createMotionTween(0, LAST);
            timeline.layers[turnMaskIndex].frames[0].tweenEasing = 50;
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
                // setCustomFill/setCustomStroke act on the current selection (docs/animate-quirks.md).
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
        timeline = doc.getTimeline();
        var selectionIndex = findLayer("masked_turn");
        timeline.currentLayer = selectionIndex;
        timeline.currentFrame = 0;
        // doc.selection adds to the current selection (docs/animate-quirks.md), and addItemToDocument
        // leaves the new instance selected, so clear it before asking for exactly one element.
        doc.selectNone();
        doc.selection = [timeline.layers[selectionIndex].frames[0].elements[0]];
        if (!doc.selection || doc.selection.length !== 1) {
            throw new Error("mask instance fixture selection readback differs: length=" +
                (doc.selection ? doc.selection.length : "typeof " + typeof doc.selection));
        }
        return result;
    })()`;
}

/**
 * Reads the matrix from one pose readback row.
 * @param {string[]} row Pose row: tag, mask layer, frame, matrix a/b/c/d/tx/ty, tween type, easing, scaleX, scaleY, rotation.
 * @param {number} [matrixIndex] Index of the comma-separated matrix field.
 * @returns {Matrix} Pose matrix.
 */
function poseMatrix(row, matrixIndex = 3) {
    const values = row[matrixIndex].split(",").map(Number);
    return { a: values[0], b: values[1], c: values[2], d: values[3], tx: values[4], ty: values[5] };
}

/**
 * Places one rectangle's corners with an affine matrix.
 * @param {Rect} rect Symbol-local rectangle.
 * @param {Matrix} matrix Pose matrix.
 * @returns {Quad} Four stage points in corner order.
 */
function stageQuad(rect, matrix) {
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
function quadCenter(quad) {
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
function quadRect(quad) {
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
function pointInQuad(point, quad) {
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
 * Asserts the Classic-tweened Graphic-instance mask readback: one Graphic symbol frame, the mask
 * and masked layers, the Classic span, the eased end pose and the held masked rectangle.
 * @param {string} readback Tab-delimited fixture readback rows.
 */
export function assertInstanceMaskReadback(readback) {
    const rows = readbackRows(readback);
    const documentRow = rows("document")[0];
    assert.ok(documentRow, "the fixture document reads back");
    assert.equal(
        documentRow[1]?.toUpperCase(),
        "#FFFFFF",
        `the fixture background read back as ${documentRow[1]}; the pixel probes rely on white`,
    );
    assert.equal(documentRow[2], String(WIDTH), "the fixture stage width reads back");
    assert.equal(documentRow[3], String(HEIGHT), "the fixture stage height reads back");
    const symbol = rows("symbol")[0];
    assert.ok(symbol, "the shared mask symbol reads back");
    assert.ok(
        sameRect(rowRectAt(symbol, 1), MASK_INSTANCE_SYMBOL_RECT, 0.01),
        `mask symbol bounds read back as ${JSON.stringify(rowRectAt(symbol, 1))}`,
    );
    assert.equal(symbol[5], "4", "the mask symbol is one closed rectangle");
    assert.equal(symbol[6], "solid", "the mask symbol fill is solid");
    assert.equal(symbol[7]?.toLowerCase(), "#00ff00", "the mask symbol keeps its authored fill");
    assert.equal(symbol[8], "1", "the mask symbol holds exactly one frame");
    assert.equal(symbol[9], "graphic", "the mask symbol is a Graphic item");
    const layers = rows("layer");
    const pairs = [{ mask: "mask_turn", masked: "masked_turn", maskedRect: MASK_INSTANCE_TURN_MASKED_RECT }];
    for (const pair of pairs) {
        const maskLayer = layers.find((row) => row[2] === pair.mask);
        const maskedLayer = layers.find((row) => row[2] === pair.masked);
        assert.ok(maskLayer && maskedLayer, `both ${pair.mask} layers are readable`);
        assert.equal(Number(maskedLayer?.[1]), Number(maskLayer?.[1]) + 1, `${pair.masked} sits below its mask`);
        assert.equal(maskLayer?.[3], "mask", `Animate reads ${pair.mask} as a mask layer`);
        assert.equal(maskedLayer?.[3], "masked", `Animate reads ${pair.masked} as a masked layer`);
        assert.equal(maskLayer?.[4], "", `the ${pair.mask} layer has no parent`);
        assert.equal(maskedLayer?.[4], pair.mask, `Animate reports ${pair.masked}.parentLayer.name as ${pair.mask}`);
        assert.equal(maskLayer?.[5], "1", `${pair.mask} holds one instance`);
        assert.equal(maskLayer?.[6], String(MASK_INSTANCE_FRAMES), `${pair.mask} holds every exported frame`);
        assert.equal(maskedLayer?.[6], String(MASK_INSTANCE_FRAMES), `${pair.masked} holds every exported frame`);
        const maskedRow = rows("masked").find((row) => row[1] === pair.masked);
        assert.ok(maskedRow, `${pair.masked} bounds read back`);
        assert.ok(
            sameRect(rowRectAt(maskedRow, 2), pair.maskedRect, 0.01),
            `${pair.masked} bounds read back as ${JSON.stringify(rowRectAt(maskedRow, 2))}`,
        );
        assert.equal(maskedRow[6], "4", `${pair.masked} is one closed rectangle`);
        assert.equal(maskedRow[7], "solid", `${pair.masked} fill is solid`);
        assert.equal(maskedRow[8]?.toLowerCase(), MASKED_COLOR.toLowerCase(), `${pair.masked} keeps its fill`);
        const startPose = rows("pose").find((row) => row[1] === pair.mask && row[2] === "0");
        const endPose = rows("pose").find((row) => row[1] === pair.mask && row[2] === String(MASK_INSTANCE_FRAMES - 1));
        assert.ok(startPose && endPose, `${pair.mask} poses read back at both keys`);
        assert.equal(startPose[4], "motion", `${pair.mask} starts a Classic span`);
        assert.equal(endPose[4], "none", `${pair.mask}'s terminal keyframe is not tweened`);
        assert.equal(Number(startPose[5]), 50, `${pair.mask} keeps its authored easing`);
        assert.ok(Math.abs(Number(endPose[6]) - 0.7) <= 0.01, `${pair.mask} ends at scaleX 0.7`);
        assert.ok(Math.abs(Number(endPose[7]) - 0.6) <= 0.01, `${pair.mask} ends at scaleY 0.6`);
        // rotation reads NaN when a skew is present; the skewY axis carries it (docs/animate-quirks.md).
        assert.ok(Math.abs(Number(endPose[9]) - 12) <= 0.5, `${pair.mask} ends at skewX 12 degrees`);
        assert.ok(Math.abs(Number(endPose[10]) - 25) <= 0.5, `${pair.mask} ends at skewY 25 degrees (rotation)`);
        // The eased span also translates, so the smoke fixture still covers a moving mask.
        const startMatrix = poseMatrix(startPose),
            endMatrix = poseMatrix(endPose);
        assert.ok(
            Math.hypot(endMatrix.tx - startMatrix.tx, endMatrix.ty - startMatrix.ty) > 10,
            `${pair.mask} really translates`,
        );
    }
}

/**
 * Measures the mask quad and pre-checks the pixel probes before any live export.
 * The eased mask shrinks, so its start corner is covered on frame 0 and clipped on the last frame.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {InstancePoses} The mask quads and the frame probes.
 */
export function instanceMaskFixturePoses(readback) {
    const rows = readbackRows(readback);
    const symbol = rowRectAt(rows("symbol")[0], 1);
    /** Reads one mask layer's pose row at one frame.
     * @param {string} name Mask layer name.
     * @param {number} frame Zero-based frame.
     * @returns {Matrix} Pose matrix.
     */
    const pose = (name, frame) =>
        poseMatrix(/** @type {string[]} */ (rows("pose").find((row) => row[1] === name && row[2] === String(frame))));
    const last = MASK_INSTANCE_FRAMES - 1;
    const turn = { start: stageQuad(symbol, pose("mask_turn", 0)), end: stageQuad(symbol, pose("mask_turn", last)) };
    // Pixel probes must name whole pixels; round first, then prove the rounded point discriminates.
    /** Rounds one probe point to whole pixels.
     * @param {number[]} point Fractional point.
     * @returns {PointPair} Rounded point.
     */
    const roundPoint = (point) => /** @type {PointPair} */ ([Math.round(point[0]), Math.round(point[1])]);
    const inside = roundPoint(quadCenter(turn.end));
    const turnCorner = turn.start[0];
    const turnCentre = quadCenter(turn.start);
    const startOnly = roundPoint([
        turnCorner[0] + (turnCentre[0] - turnCorner[0]) * 0.12,
        turnCorner[1] + (turnCentre[1] - turnCorner[1]) * 0.12,
    ]);
    /** @type {PointPair} */
    const outside = [MASK_INSTANCE_TURN_MASKED_RECT.left + 3, MASK_INSTANCE_TURN_MASKED_RECT.top + 3];
    // The fixture must give each probe a discriminating pose before the live run spends a capture.
    assert.ok(pointInQuad(inside, turn.start) && pointInQuad(inside, turn.end), "the eased window keeps its centre");
    assert.ok(
        pointInQuad(startOnly, turn.start) && !pointInQuad(startOnly, turn.end),
        "the shrinking eased window clips its start corner",
    );
    assert.ok(
        !pointInQuad(outside, turn.start) && !pointInQuad(outside, turn.end),
        "the probe outside the mask stays outside",
    );
    return { turn, probes: { inside, startOnly, outside } };
}

/**
 * Asserts one captured frame against the instance mask probes: only the mask window shows the blue
 * masked shape, and the eased window clips its start corner on the last frame.
 * @param {import("pngjs").PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
 * @param {number} frameIndex Zero-based frame the capture shows.
 * @param {InstanceProbes} probes Probe points from instanceMaskFixturePoses.
 */
export function assertInstanceMaskFramePng(png, label, frameIndex, probes) {
    const { rgb } = whiteForeground(png);
    const keep = [255, 255, 255];
    const fill = [0, 0, 255];
    const last = frameIndex === MASK_INSTANCE_FRAMES - 1;
    /** Reads one probe pixel.
     * @param {PointPair} point Probe point.
     * @returns {number[]} RGB triplet.
     */
    const at = (point) => compositedPixelAt(rgb, png.width, point[0], point[1]);
    assert.deepEqual(at(probes.inside), fill, `${label} eased window keeps its centre covered`);
    assert.deepEqual(
        at(probes.startOnly),
        last ? keep : fill,
        `${label} eased window clips its start corner on the last frame`,
    );
    assert.deepEqual(at(probes.outside), keep, `${label} clips the masked shape outside the window`);
}

/**
 * Asserts the exported Classic-instance mask: per-frame hold keys over the readback quad and the
 * static masked contour. The layer is resolved from its wire content (`hasMask`) because the
 * exporter names a shape layer after its element ("Rectangle"), not after the Animate layer.
 * @param {LottieAnimation} animation Exported Lottie JSON.
 * @param {InstancePoses} poses Measured mask quads from instanceMaskFixturePoses.
 */
export function assertInstanceMaskJson(animation, poses) {
    assert.equal(animation.layers.length, 1, "the mask layer emits no drawable layer");
    const layer = animation.layers[0];
    assert.equal(layer.hasMask, true, "the masked layer carries hasMask");
    assert.equal(layer.masksProperties?.length, 1, "the masked layer carries one mask");
    const property = layer.masksProperties[0];
    assert.equal(property.inv, false, "the mask is not inverted");
    assert.equal(property.mode, "a", "the mask is additive");
    assert.equal(property.pt.a, 1, "a moving instance mask writes an animated path");
    const keys = /** @type {PathKey[]} */ (property.pt.k);
    assert.equal(keys.length, MASK_INSTANCE_FRAMES + 1, "the mask has one key per frame plus the end key");
    assert.deepEqual(
        keys.slice(0, MASK_INSTANCE_FRAMES).map((key) => key.t),
        Array.from({ length: MASK_INSTANCE_FRAMES }, (_, frame) => frame),
        "the mask keys name every exported frame",
    );
    assert.ok(
        keys.slice(0, MASK_INSTANCE_FRAMES).every((key) => key.h === 1),
        "the per-frame mask keys hold",
    );
    const first = pathBounds(keys[0].s[0]);
    const terminal = pathBounds(keys[MASK_INSTANCE_FRAMES - 1].s[0]);
    assert.ok(sameRect(first, quadRect(poses.turn.start), 1), "the first mask key uses the start pose");
    assert.ok(sameRect(terminal, quadRect(poses.turn.end), 1), "the last mask key uses the end pose");
    const content = /** @type {ShapeItem[]} */ (shapeItems(layer)).find(({ ty }) => ty === "sh");
    assert.ok(content, "the masked layer keeps its contour");
    const contentPath = content.ks.a === 0 ? content.ks.k : content.ks.k[0].s[0];
    assert.ok(
        sameRect(pathBounds(contentPath), MASK_INSTANCE_TURN_MASKED_RECT, 1),
        "the masked contour matches its authored rectangle",
    );
}

/**
 * Builds one disposable Canvas document with one Classic-tweened Graphic-instance stage mask,
 * asserts its Animate readback and probe geometry, exports it, checks the animated mask JSON,
 * publishes it, and compares the published clip with lottie-web on every frame. The exporter accepts
 * several mask stacks per scope; this fixture keeps one pair so it isolates the animated mask.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the instance mask case is recorded.
 */
async function runMaskInstanceCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const instanceDir = join(maskDir, "instance-tween");
    await Promise.all([
        mkdir(join(instanceDir, "lottie"), { recursive: true }),
        mkdir(join(instanceDir, "lottie-png"), { recursive: true }),
        mkdir(join(instanceDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(instanceDir, `${MASK_INSTANCE_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildInstanceMaskFixtureCode(document.pathURI), "create instance stage mask fixture"),
    );
    await writeFile(join(instanceDir, "fixture-readback.tsv"), `${readback}\n`);
    assertInstanceMaskReadback(readback);
    const poses = instanceMaskFixturePoses(readback);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(instanceDir, "lottie") }),
        "export_lottie instance stage mask",
    );
    assert.equal(exported.frameCount, MASK_INSTANCE_FRAMES, "the instance mask fixture exports every frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported instance masks report no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertInstanceMaskJson(animation, poses);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas instance mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(instanceDir, `${MASK_INSTANCE_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        instanceDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_INSTANCE_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: instanceDir,
            renderedDir: join(instanceDir, "lottie-png"),
            differenceDir: join(instanceDir, "difference-png"),
            logPath,
            frameCount: MASK_INSTANCE_FRAMES,
        },
    );
    for (const frame of [0, MASK_INSTANCE_FRAMES - 1]) {
        await assertInstanceMaskFramePng(
            PNG.sync.read(await readFile(capture.framePaths[frame])),
            `the published Canvas movie (frame ${frame})`,
            frame,
            poses.probes,
        );
        await assertInstanceMaskFramePng(
            PNG.sync.read(
                await readFile(join(instanceDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`)),
            ),
            `the lottie-web render (frame ${frame})`,
            frame,
            poses.probes,
        );
    }
    await writeFile(
        join(instanceDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                poses: { start: quadRect(poses.turn.start), end: quadRect(poses.turn.end) },
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(
        `Classic-tweened Graphic-instance stage mask read back, exported and compared on ${MASK_INSTANCE_FRAMES} frames (${instanceDir}).`,
    );
}

export const MASK_MOVING_DOCUMENT_NAME = "lottie-mask-moving-content-smoke";
/** Exported frames of the moving-content mask fixture. */
export const MASK_MOVING_FRAMES = 12;
/** Static rectangle mask window the moving content crosses. */
export const MASK_MOVING_MASK_RECT = { left: 200, top: 100, right: 380, bottom: 300 };
/** The masked symbol's one local shape rectangle. */
export const MASK_MOVING_SYMBOL_RECT = { left: 0, top: 140, right: 160, bottom: 260 };
/** The content instance's authored start x: the rectangle only just overlaps the mask window, so frame 0 has foreground. */
export const MASK_MOVING_START_X = 70;
/** The content instance's authored end x: the rectangle sits across the window. */
export const MASK_MOVING_END_X = 200;
/**
 * Pixel probes derived from the readback: `enters` is inside the window and only the end pose,
 * `clipped` is covered by the start pose but outside the window on every frame.
 */
export const MASK_MOVING_PROBES = { enters: { x: 355, y: 180 }, clipped: { x: 100, y: 180 } };

/**
 * Builds one rectangle mask over one Classic-tweened Graphic instance on the masked layer. The
 * content moves horizontally from outside the window into it, so the exported per-frame content
 * contours must stay clipped to the static mask.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildMovingMaskFixtureCode(pathURI) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected moving-content mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var timeline = doc.getTimeline(), operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10), LAST = ${MASK_MOVING_FRAMES - 1};
        var SYMBOL = ${JSON.stringify(MASK_MOVING_SYMBOL_RECT)};
        var SYMBOL_NAME = "moving_sym";
        /** Extends one stage layer to the exported frame count.
         * @param layerName Layer name.
         * @returns Nothing.
         */
        function holdLayer(layerName) {
            var live = doc.getTimeline(), index = findLayer(layerName);
            var frames = live.layers[index].frames.length;
            live.currentLayer = index;
            if (frames < LAST + 1) live.insertFrames(LAST + 1 - frames, false, 0);
        }
        /** Reads the post-restore fixture rows; the caller runs it after the toolbar restore.
         * @returns Tab-delimited layer, mask, symbol, pose and document rows.
         */
        var readFixtureRows = function () {
            var stage = doc.getTimeline(), rows = [], layerNames = ["mask_layer", "masked_layer"], indices = [];
            for (var nameIndex = 0; nameIndex < layerNames.length; nameIndex++) {
                var layerName = layerNames[nameIndex], index = findLayer(layerName);
                var layer = index < 0 ? null : stage.layers[index];
                if (!layer) throw new Error("fixture layer missing: " + layerName);
                indices[nameIndex] = index;
                var parentName = "";
                try {
                    parentName = layer.parentLayer ? String(layer.parentLayer.name) : "";
                } catch (parentError) {
                    parentName = "unreadable";
                }
                rows.push(["layer", index, layerName, String(layer.layerType), parentName,
                    layer.frames[0].elements.length, String(layer.frames.length)].join(TAB));
            }
            var maskElement = stage.layers[indices[0]].frames[0].elements[0];
            var maskBounds = shapeBounds("mask shape", maskElement);
            var maskContour = solidContour(maskElement, "mask shape");
            rows.push(["mask", maskBounds.left, maskBounds.top, maskBounds.right, maskBounds.bottom,
                edgeCount(maskContour, "mask shape"), String(maskContour.fill.style),
                String(maskContour.fill.color)].join(TAB));
            // Reading the instance's Library timeline is read-only (probe mask-instance-library-read).
            var maskedElement = stage.layers[indices[1]].frames[0].elements[0];
            if (!maskedElement || maskedElement.instanceType !== "symbol") throw new Error("masked layer holds no instance");
            var symbolItem = maskedElement.libraryItem, inner = symbolItem.timeline;
            var innerElement = inner.layers[0].frames[0].elements[0];
            var symbolBounds = shapeBounds("moving symbol", innerElement);
            var symbolContour = solidContour(innerElement, "moving symbol");
            rows.push(["symbol", symbolBounds.left, symbolBounds.top, symbolBounds.right, symbolBounds.bottom,
                edgeCount(symbolContour, "moving symbol"), String(symbolContour.fill.style),
                String(symbolContour.fill.color), String(inner.frameCount), String(symbolItem.itemType)].join(TAB));
            var poseFrames = [0, LAST];
            for (var poseNo = 0; poseNo < poseFrames.length; poseNo++) {
                var frameIndex = poseFrames[poseNo];
                stage.currentFrame = frameIndex;
                var frame = stage.layers[indices[1]].frames[frameIndex];
                var element = frame.elements[0], matrix = element.matrix;
                rows.push(["pose", "masked_layer", frameIndex,
                    [matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty].join(","),
                    String(frame.tweenType || "none"), String(frame.tweenEasing)].join(TAB));
            }
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
            timeline.layers[0].name = "masked_layer";
            // The moving content is one Graphic symbol holding one fill-only raw rectangle.
            if (!doc.library.addNewItem("graphic", SYMBOL_NAME)) throw new Error("could not add " + SYMBOL_NAME);
            doc.library.editItem(SYMBOL_NAME);
            var symbolTimeline = doc.getTimeline();
            symbolTimeline.currentFrame = 0;
            symbolTimeline.currentLayer = 0;
            drawRect(SYMBOL, "${MASKED_COLOR}");
            var symbolElement = symbolTimeline.layers[0].frames[0].elements[0];
            assertNoStroke("moving symbol shape", symbolElement);
            if (!sameRect(shapeBounds("moving symbol shape", symbolElement), SYMBOL, 0.01)) {
                throw new Error("moving symbol bounds differ from the authored rectangle");
            }
            doc.exitEditMode();
            timeline = doc.getTimeline();
            var maskedIndex = findLayer("masked_layer");
            timeline.currentLayer = maskedIndex;
            timeline.currentFrame = 0;
            doc.selectNone();
            if (!doc.library.addItemToDocument({ x: ${MASK_MOVING_START_X}, y: 0 }, SYMBOL_NAME)) {
                throw new Error("could not place " + SYMBOL_NAME);
            }
            // addItemToDocument offsets by content bounds, so the authored x/y makes the pose deterministic.
            timeline.layers[maskedIndex].frames[0].elements[0].x = ${MASK_MOVING_START_X};
            timeline.layers[maskedIndex].frames[0].elements[0].y = 0;
            holdLayer("masked_layer");
            timeline.currentLayer = maskedIndex;
            timeline.currentFrame = LAST;
            timeline.insertKeyframe(LAST);
            var endElement = timeline.layers[maskedIndex].frames[LAST].elements[0];
            endElement.x = ${MASK_MOVING_END_X};
            endElement.y = 0;
            timeline.currentLayer = maskedIndex;
            timeline.currentFrame = 0;
            timeline.createMotionTween(0, LAST);
            timeline.layers[maskedIndex].frames[0].tweenEasing = 0;
            // The mask layer goes above the moving content; Animate does not mark the layer below it.
            timeline.currentLayer = maskedIndex;
            timeline.currentFrame = 0;
            timeline.addNewLayer("mask_layer", "mask", true);
            var maskIndex = findLayer("mask_layer");
            if (maskIndex < 0) throw new Error("mask layer was not inserted");
            // addNewLayer inserts above the current layer, so the masked layer's index shifted.
            timeline.layers[findLayer("masked_layer")].layerType = "masked";
            timeline.currentLayer = maskIndex;
            timeline.currentFrame = 0;
            drawRect(${JSON.stringify(MASK_MOVING_MASK_RECT)}, "#00FF00");
            var maskElement = timeline.layers[maskIndex].frames[0].elements[0];
            assertNoStroke("mask shape", maskElement);
            if (!sameRect(shapeBounds("mask shape", maskElement), ${JSON.stringify(MASK_MOVING_MASK_RECT)}, 0.01)) {
                throw new Error("mask shape bounds differ from the authored rectangle");
            }
            holdLayer("mask_layer");
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
                // setCustomFill/setCustomStroke act on the current selection (docs/animate-quirks.md).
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
        timeline = doc.getTimeline();
        var selectionIndex = findLayer("masked_layer");
        timeline.currentLayer = selectionIndex;
        timeline.currentFrame = 0;
        // doc.selection adds to the current selection (docs/animate-quirks.md).
        doc.selectNone();
        doc.selection = [timeline.layers[selectionIndex].frames[0].elements[0]];
        if (!doc.selection || doc.selection.length !== 1) throw new Error("moving mask fixture selection readback differs");
        return result;
    })()`;
}

/**
 * Asserts the moving-content mask readback: both layer types and parent, the mask window, the
 * symbol's single local contour and the content's Classic span start/terminal poses.
 * @param {string} readback Tab-delimited fixture readback rows.
 */
export function assertMovingContentMaskReadback(readback) {
    const rows = readbackRows(readback);
    const documentRow = rows("document")[0];
    assert.ok(documentRow, "the moving-content fixture document reads back");
    assert.equal(documentRow[1]?.toUpperCase(), "#FFFFFF", "the fixture background reads back white");
    assert.equal(documentRow[2], String(WIDTH), "the fixture stage width reads back");
    assert.equal(documentRow[3], String(HEIGHT), "the fixture stage height reads back");
    const layers = rows("layer");
    const maskLayer = layers.find((row) => row[2] === "mask_layer");
    const maskedLayer = layers.find((row) => row[2] === "masked_layer");
    assert.ok(maskLayer && maskedLayer, "both moving-content mask layers are readable");
    assert.equal(Number(maskedLayer?.[1]), Number(maskLayer?.[1]) + 1, "the masked layer sits below the mask");
    assert.equal(maskLayer?.[3], "mask", "Animate reads the mask layer type");
    assert.equal(maskedLayer?.[3], "masked", "Animate reads the masked layer type");
    assert.equal(maskLayer?.[4], "", "the mask layer has no parent");
    assert.equal(maskedLayer?.[4], "mask_layer", "Animate reports masked_layer.parentLayer.name as mask_layer");
    assert.equal(maskLayer?.[6], String(MASK_MOVING_FRAMES), "the mask layer holds every exported frame");
    assert.equal(maskedLayer?.[6], String(MASK_MOVING_FRAMES), "the masked layer holds every exported frame");
    assert.equal(maskedLayer?.[5], "1", "the masked layer holds one instance");
    const mask = rows("mask")[0];
    assert.ok(mask, "the mask window reads back");
    assert.ok(
        sameRect(rowRectAt(mask, 1), MASK_MOVING_MASK_RECT, 0.01),
        `mask bounds read back as ${JSON.stringify(rowRectAt(mask, 1))}`,
    );
    assert.equal(mask[5], "4", "the mask is one closed rectangle");
    assert.equal(mask[6], "solid", "the mask fill is solid");
    assert.equal(mask[7]?.toLowerCase(), "#00ff00", "the mask keeps its authored fill after the toolbar restore");
    const symbol = rows("symbol")[0];
    assert.ok(symbol, "the moving content symbol reads back");
    assert.ok(
        sameRect(rowRectAt(symbol, 1), MASK_MOVING_SYMBOL_RECT, 0.01),
        `moving symbol bounds read back as ${JSON.stringify(rowRectAt(symbol, 1))}`,
    );
    assert.equal(symbol[5], "4", "the moving symbol is one closed rectangle");
    assert.equal(symbol[6], "solid", "the moving symbol fill is solid");
    assert.equal(symbol[7]?.toLowerCase(), "#0000ff", "the moving symbol keeps its authored fill");
    assert.equal(symbol[8], "1", "the moving symbol holds exactly one frame");
    assert.equal(symbol[9], "graphic", "the moving symbol is a Graphic item");
    const poses = rows("pose");
    const start = poses.find((row) => row[2] === "0");
    const end = poses.find((row) => row[2] === String(MASK_MOVING_FRAMES - 1));
    assert.ok(start && end, "the content poses read back at both keys");
    assert.equal(start[4], "motion", "the content starts a Classic span");
    assert.equal(end[4], "none", "the content's terminal keyframe is not tweened");
    assert.equal(Number(start[5]), 0, "the content keeps its authored linear easing");
    const startMatrix = poseMatrix(start),
        endMatrix = poseMatrix(end);
    // createMotionTween may adjust the authored pose to the symbol's registration point, so the
    // readback (not the authored x) is the source; only the authored motion direction is asserted.
    assert.ok(
        endMatrix.tx - startMatrix.tx > 100,
        `the content really moves right: ${startMatrix.tx} to ${endMatrix.tx}`,
    );
    assert.ok(Math.abs(endMatrix.ty - startMatrix.ty) <= 0.01, "the content only moves horizontally");
}

/**
 * Measures the content quads and pre-checks the pixel probes before any live export.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {MovingPoses} Start/end content quads and the probe points.
 */
export function movingContentFixturePoses(readback) {
    const rows = readbackRows(readback);
    const symbol = rowRectAt(rows("symbol")[0], 1);
    /** Reads one content pose row.
     * @param {number} frame Zero-based frame.
     * @returns {Matrix} Pose matrix.
     */
    const pose = (frame) => poseMatrix(/** @type {string[]} */ (rows("pose").find((row) => row[2] === String(frame))));
    const last = MASK_MOVING_FRAMES - 1;
    const start = stageQuad(symbol, pose(0));
    const end = stageQuad(symbol, pose(last));
    const window = MASK_MOVING_MASK_RECT;
    /** Tells whether a point lies inside the static mask window.
     * @param {Point} point Tested point.
     * @returns {boolean} True inside the window.
     */
    const inWindow = (point) =>
        point.x >= window.left && point.x <= window.right && point.y >= window.top && point.y <= window.bottom;
    /** Converts a probe object to the point pair `pointInQuad` reads.
     * @param {Point} probe Probe with x and y.
     * @returns {PointPair} Point pair.
     */
    const xy = (probe) => /** @type {PointPair} */ ([probe.x, probe.y]);
    assert.ok(
        pointInQuad(xy(MASK_MOVING_PROBES.enters), end) && !pointInQuad(xy(MASK_MOVING_PROBES.enters), start),
        "the moving content reaches the entering probe only at its end pose",
    );
    assert.ok(inWindow(MASK_MOVING_PROBES.enters), "the entering probe lies inside the mask window");
    assert.ok(
        pointInQuad(xy(MASK_MOVING_PROBES.clipped), start) && !inWindow(MASK_MOVING_PROBES.clipped),
        "the clipped probe is covered at the start pose but outside the mask window",
    );
    return { start, end, probes: MASK_MOVING_PROBES };
}

/**
 * Asserts one captured moving-content frame: the window shows the content only where the content
 * overlaps it, and the entering probe turns blue on the last frame.
 * @param {import("pngjs").PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
 * @param {number} frameIndex Zero-based frame the capture shows.
 * @param {MovingProbes} probes Probe points from movingContentFixturePoses.
 */
export function assertMovingContentFramePng(png, label, frameIndex, probes) {
    const { rgb } = whiteForeground(png);
    const keep = [255, 255, 255];
    const fill = [0, 0, 255];
    const last = frameIndex === MASK_MOVING_FRAMES - 1;
    /** Reads one probe pixel.
     * @param {Point} point Probe point.
     * @returns {number[]} RGB triplet.
     */
    const at = (point) => compositedPixelAt(rgb, png.width, point.x, point.y);
    assert.deepEqual(at(probes.clipped), keep, `${label} clips the content outside the mask window`);
    assert.deepEqual(at(probes.enters), last ? fill : keep, `${label} shows the content once it enters the window`);
}

/**
 * Asserts the exported moving-content mask: the static mask and one per-frame hold key per frame on
 * the content's path, with the first/last keys over the readback quads.
 * @param {LottieAnimation} animation Exported Lottie JSON.
 * @param {MovingPoses} poses Measured content quads from movingContentFixturePoses.
 */
export function assertMovingContentMaskJson(animation, poses) {
    assert.equal(animation.layers.length, 1, "the mask layer emits no drawable layer");
    const layer = animation.layers[0];
    assert.equal(layer.hasMask, true, "the masked content carries hasMask");
    assert.equal(layer.masksProperties?.length, 1, "the masked content carries one mask");
    const property = layer.masksProperties[0];
    assert.equal(property.pt.a, 0, "the static mask writes one path value");
    assert.ok(
        sameRect(pathBounds(/** @type {Path} */ (property.pt.k)), MASK_MOVING_MASK_RECT, 1),
        "the mask matches its authored window",
    );
    const content = /** @type {ShapeItem[]} */ (shapeItems(layer)).find(({ ty }) => ty === "sh");
    assert.ok(content, "the moving content keeps its contour");
    assert.equal(content.ks.a, 1, "the per-frame content contours become one hold key each");
    const keys = /** @type {PathKey[]} */ (content.ks.k);
    assert.deepEqual(
        keys.slice(0, MASK_MOVING_FRAMES).map((key) => key.t),
        Array.from({ length: MASK_MOVING_FRAMES }, (_, frame) => frame),
        "the content keys name every exported frame",
    );
    assert.ok(
        keys.slice(0, MASK_MOVING_FRAMES).every((key) => key.h === 1),
        "the per-frame content keys hold",
    );
    assert.ok(sameRect(pathBounds(keys[0].s[0]), quadRect(poses.start), 1), "the first key uses the start pose");
    assert.ok(
        sameRect(pathBounds(keys[MASK_MOVING_FRAMES - 1].s[0]), quadRect(poses.end), 1),
        "the last key uses the end pose",
    );
}

/**
 * Builds one disposable Canvas document with a rectangle mask over one Classic-tweened Graphic
 * instance on the masked layer, asserts its readback and probe geometry, exports it, checks the
 * per-frame content keys, publishes it, and compares the published clip with lottie-web on every
 * frame.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the moving-content case is recorded.
 */
async function runMaskMovingContentCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const movingDir = join(maskDir, "moving-content");
    await Promise.all([
        mkdir(join(movingDir, "lottie"), { recursive: true }),
        mkdir(join(movingDir, "lottie-png"), { recursive: true }),
        mkdir(join(movingDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(movingDir, `${MASK_MOVING_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildMovingMaskFixtureCode(document.pathURI), "create moving-content stage mask fixture"),
    );
    await writeFile(join(movingDir, "fixture-readback.tsv"), `${readback}\n`);
    assertMovingContentMaskReadback(readback);
    const poses = movingContentFixturePoses(readback);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(movingDir, "lottie") }),
        "export_lottie moving-content stage mask",
    );
    assert.equal(exported.frameCount, MASK_MOVING_FRAMES, "the moving-content fixture exports every frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the moving content reports no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertMovingContentMaskJson(animation, poses);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas moving-content mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(movingDir, `${MASK_MOVING_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        movingDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_MOVING_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: movingDir,
            renderedDir: join(movingDir, "lottie-png"),
            differenceDir: join(movingDir, "difference-png"),
            logPath,
            frameCount: MASK_MOVING_FRAMES,
        },
    );
    for (const frame of [0, MASK_MOVING_FRAMES - 1]) {
        await assertMovingContentFramePng(
            PNG.sync.read(await readFile(capture.framePaths[frame])),
            `the published Canvas movie (frame ${frame})`,
            frame,
            poses.probes,
        );
        await assertMovingContentFramePng(
            PNG.sync.read(await readFile(join(movingDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`))),
            `the lottie-web render (frame ${frame})`,
            frame,
            poses.probes,
        );
    }
    await writeFile(
        join(movingDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                poses: { start: quadRect(poses.start), end: quadRect(poses.end) },
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(
        `Classic-tweened moving masked content read back, exported and compared on ${MASK_MOVING_FRAMES} frames (${movingDir}).`,
    );
}

export const MASK_HOIST_DOCUMENT_NAME = "lottie-mask-hoist-mc-smoke";
/** Exported frames of the hoisted MovieClip mask fixture. */
export const MASK_HOIST_FRAMES = 2;
/** MovieClip definition's masked rectangle (clip-local). */
export const MASK_HOIST_MASKED_RECT = { left: 0, top: 0, right: 60, bottom: 40 };
/** MovieClip definition's one-frame mask symbol rectangle (clip-local). */
export const MASK_HOIST_MASK_RECT = { left: 0, top: 0, right: 80, bottom: 60 };
/** Mask instance pose inside the MovieClip definition. */
export const MASK_HOIST_MASK_POSE = { x: 10, y: 10 };
/** MovieClip placement inside the host Graphic. */
export const MASK_HOIST_CLIP_POSE = { x: 40, y: 40 };
/** Host Graphic placement on the stage. */
export const MASK_HOIST_STAGE = { x: 20, y: 20 };
/** Pixel probes in stage coordinates. */
export const MASK_HOIST_PROBES = {
    inside: { x: 90, y: 85 },
    outsideMask: { x: 65, y: 65 },
    outsideContent: { x: 140, y: 85 },
};

/**
 * Builds the hoisted-MovieClip mask fixture: a Graphic host holding a two-frame MovieClip whose
 * definition has its own static mask pair. Only Graphics sit above the clip, so the export hoists it
 * to its own stage precomp row and exports the clip's definition as its own comp.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildHoistedMovieClipMaskFixtureCode(pathURI) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected hoisted MovieClip mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10), LAST = ${MASK_HOIST_FRAMES - 1};
        var MASKED = ${JSON.stringify(MASK_HOIST_MASKED_RECT)};
        var SHAPE = ${JSON.stringify(MASK_HOIST_MASK_RECT)};
        var MASK_POSE = ${JSON.stringify(MASK_HOIST_MASK_POSE)};
        var CLIP_POSE = ${JSON.stringify(MASK_HOIST_CLIP_POSE)};
        var STAGE = ${JSON.stringify(MASK_HOIST_STAGE)};
        /** Extends one layer to the last exported frame with its own keyframe.
         * @param timeline Timeline holding the layer.
         * @param layerIndex Zero-based layer.
         * @returns Nothing.
         */
        function holdLayer(timeline, layerIndex) {
            timeline.currentLayer = layerIndex;
            timeline.currentFrame = LAST;
            timeline.insertKeyframe(LAST);
        }
        /** Reads the post-restore fixture rows.
         * @returns Tab-delimited layer, definition and pose rows.
         */
        var readFixtureRows = function () {
            var stage = doc.getTimeline(), rows = [];
            var stageLayer = stage.layers[timelineLayer(stage, "inst_host")];
            var hostElement = stageLayer.frames[0].elements[0];
            rows.push(["stagePose", matrixRow(hostElement)].join(TAB));
            var hostItem = hostElement.libraryItem, host = hostItem.timeline;
            rows.push(["outer", String(hostItem.name), String(hostItem.itemType),
                String(host.frameCount), String(host.layers.length)].join(TAB));
            for (var layerIndex = 0; layerIndex < host.layers.length; layerIndex++) {
                var layer = host.layers[layerIndex], parent = null;
                try { parent = layer.parentLayer || null; } catch (parentError) { parent = null; }
                rows.push(["outerLayer", layer.name, String(layer.layerType),
                    parent ? String(parent.name) : ""].join(TAB));
            }
            var clipElement = host.layers[0].frames[0].elements[0];
            rows.push(["clip", matrixRow(clipElement), String(clipElement.libraryItem.name),
                String(clipElement.libraryItem.itemType)].join(TAB));
            var clip = clipElement.libraryItem.timeline;
            rows.push(["clipTimeline", String(clip.frameCount), String(clip.layers.length)].join(TAB));
            for (var clipLayerIndex = 0; clipLayerIndex < clip.layers.length; clipLayerIndex++) {
                var clipLayer = clip.layers[clipLayerIndex], clipParent = null;
                try { clipParent = clipLayer.parentLayer || null; } catch (clipError) { clipParent = null; }
                rows.push(["clipLayer", clipLayer.name, String(clipLayer.layerType),
                    clipParent ? String(clipParent.name) : ""].join(TAB));
            }
            var maskLayer = clip.layers[timelineLayer(clip, "mask_shape")];
            var maskElement = maskLayer.frames[0].elements[0];
            rows.push(["maskInstance", matrixRow(maskElement), String(maskElement.libraryItem.name),
                String(maskElement.libraryItem.itemType), solidHull(maskElement.libraryItem.timeline.layers[0].frames[0].elements[0])].join(TAB));
            var maskedLayer = clip.layers[timelineLayer(clip, "masked_shape")];
            rows.push(["masked", solidHull(maskedLayer.frames[0].elements[0])].join(TAB));
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height),
                String(doc.type), String(stage.frameCount)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            var inner = openItem("graphic", "g_mask_plain");
            drawRect(SHAPE, "#00FF00");
            doc.exitEditMode();
            var clip = openItem("movie clip", "clip_masked");
            clip.currentLayer = 0;
            clip.currentFrame = 0;
            clip.layers[0].name = "masked_shape";
            drawRect(MASKED, "#0000FF");
            clip.currentLayer = timelineLayer(clip, "masked_shape");
            clip.addNewLayer("mask_shape", "mask", true);
            clip.layers[timelineLayer(clip, "masked_shape")].layerType = "masked";
            var clipMaskIndex = timelineLayer(clip, "mask_shape");
            var maskElement = placeItem(clip, clipMaskIndex, "g_mask_plain");
            maskElement.x = MASK_POSE.x;
            maskElement.y = MASK_POSE.y;
            holdLayer(clip, timelineLayer(clip, "masked_shape"));
            holdLayer(clip, clipMaskIndex);
            doc.selectNone();
            doc.exitEditMode();
            var host = openItem("graphic", "g_hoist_host");
            host.currentLayer = 0;
            host.currentFrame = 0;
            var clipElement = placeItem(host, 0, "clip_masked");
            clipElement.x = CLIP_POSE.x;
            clipElement.y = CLIP_POSE.y;
            doc.selectNone();
            doc.exitEditMode();
            var stage = doc.getTimeline();
            stage.currentLayer = 0;
            stage.currentFrame = 0;
            stage.layers[0].name = "inst_host";
            var hostElement = placeItem(stage, 0, "g_hoist_host");
            hostElement.x = STAGE.x;
            hostElement.y = STAGE.y;
            holdLayer(stage, 0);
            stage.currentFrame = 0;
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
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
        doc.selectNone();
        return readFixtureRows();
    })()`;
}

/**
 * Asserts the hoisted MovieClip readback: a Graphic host holding one two-frame MovieClip whose
 * definition has a mask/masked pair, one-frame mask symbol and the composed poses.
 * @param {string} readback Tab-delimited fixture readback.
 * @returns {void}
 */
export function assertHoistedMovieClipMaskReadback(readback) {
    const rows = readbackRows(readback);
    const document = rows("document")[0];
    assert.ok(document, "the hoisted fixture document reads back");
    assert.equal(document[1]?.toUpperCase(), "#FFFFFF");
    assert.equal(document[2], String(WIDTH));
    assert.equal(document[3], String(HEIGHT));
    assert.equal(document[4], "htmlcanvas");
    assert.equal(Number(document[5]), MASK_HOIST_FRAMES);
    const outer = rows("outer")[0];
    assert.ok(outer, "the host definition reads back");
    assert.equal(outer[1], "g_hoist_host");
    assert.equal(outer[2], "graphic");
    const hostLayer = rows("outerLayer")[0];
    assert.ok(hostLayer, "the host layer reads back");
    assert.equal(hostLayer[2], "normal");
    const clip = rows("clip")[0];
    assert.ok(clip, "the clip instance reads back");
    assert.equal(clip[2], "clip_masked");
    assert.equal(clip[3], "movie clip");
    const clipPose = poseMatrix(clip, 1);
    assert.ok(
        Math.abs(clipPose.tx - MASK_HOIST_CLIP_POSE.x) <= 0.05 &&
            Math.abs(clipPose.ty - MASK_HOIST_CLIP_POSE.y) <= 0.05,
        "the clip's host pose reads back",
    );
    const clipTimeline = rows("clipTimeline")[0];
    assert.equal(Number(clipTimeline[1]), MASK_HOIST_FRAMES);
    const layers = rows("clipLayer");
    const maskLayer = layers.find((row) => row[1] === "mask_shape");
    const maskedLayer = layers.find((row) => row[1] === "masked_shape");
    assert.ok(maskLayer && maskedLayer, "the clip's mask pair reads back");
    assert.equal(maskLayer[2], "mask");
    assert.equal(maskedLayer[2], "masked");
    assert.equal(maskedLayer[3], "mask_shape");
    const instance = rows("maskInstance")[0];
    assert.ok(instance, "the clip's mask instance reads back");
    assert.equal(instance[2], "g_mask_plain");
    assert.equal(instance[3], "graphic");
    const instancePose = poseMatrix(instance, 1);
    assert.equal(instancePose.tx, MASK_HOIST_MASK_POSE.x, "the mask instance x reads back");
    assert.equal(instancePose.ty, MASK_HOIST_MASK_POSE.y, "the mask instance y reads back");
    assert.ok(
        sameRect(rowRectAt(String(instance[4]).split(","), 0), MASK_HOIST_MASK_RECT, 0.05),
        "the mask symbol's rectangle reads back",
    );
    const masked = rows("masked")[0];
    assert.ok(
        sameRect(rowRectAt(String(masked[1]).split(","), 0), MASK_HOIST_MASKED_RECT, 0.05),
        "the clip's masked rectangle reads back",
    );
}

/**
 * Asserts the export keeps the hoisted clip as its own stage precomp row and its own comp with the
 * clip-local mask, while the host comp is empty.
 * @param {LottieAnimation & { assets?: { id: string, layers: LottieLayer[] }[] }} animation Exported JSON.
 * @returns {void}
 */
export function assertHoistedMovieClipMaskJson(animation) {
    const clipAsset = (animation.assets ?? []).find((candidate) => candidate.id === "comp_clip_masked");
    assert.ok(clipAsset, "the hoisted clip exports its own comp");
    const maskLayer = clipAsset.layers.find((layer) => layer.hasMask === true);
    assert.ok(maskLayer, "the hoisted comp keeps the mask pair");
    const mask = maskLayer.masksProperties?.[0];
    assert.ok(mask, "the hoisted comp carries one mask entry");
    assert.equal(mask.mode, "a");
    assert.equal(mask.pt.a, 0, "the clip's mask is static");
    const bounds = pathBounds(mask.pt.k);
    const expectedMask = {
        left: MASK_HOIST_MASK_POSE.x + MASK_HOIST_MASK_RECT.left,
        top: MASK_HOIST_MASK_POSE.y + MASK_HOIST_MASK_RECT.top,
        right: MASK_HOIST_MASK_POSE.x + MASK_HOIST_MASK_RECT.right,
        bottom: MASK_HOIST_MASK_POSE.y + MASK_HOIST_MASK_RECT.bottom,
    };
    assert.ok(
        sameRect(bounds, expectedMask, 1),
        `the hoisted comp's mask is the clip-local mask window: ${JSON.stringify(bounds)}`,
    );
    const hostAsset = (animation.assets ?? []).find((candidate) => candidate.id === "comp_g_hoist_host");
    assert.ok(hostAsset, "the host comp exists");
    assert.equal(hostAsset.layers.length, 0, "the host comp is empty after hoisting");
    const hoistRow = animation.layers.find(
        (layer) => /** @type {{ refId?: string }} */ (layer).refId === "comp_clip_masked",
    );
    assert.ok(hoistRow, "the clip takes its own stage precomp row");
    const position = /** @type {{ ks: { p: { k: number[] } } }} */ (/** @type {unknown} */ (hoistRow)).ks.p.k;
    const expectedX = MASK_HOIST_STAGE.x + MASK_HOIST_CLIP_POSE.x;
    const expectedY = MASK_HOIST_STAGE.y + MASK_HOIST_CLIP_POSE.y;
    assert.ok(
        Math.abs(position[0] - expectedX) <= 1 && Math.abs(position[1] - expectedY) <= 1,
        "the hoisted row composes the ancestor poses",
    );
}

/**
 * Asserts the fixed pixel probes of the hoisted MovieClip mask.
 * @param {PNG} png Decoded PNG.
 * @param {string} label Capture label.
 * @returns {void}
 */
export function assertHoistedMovieClipMaskFramePng(png, label) {
    const { rgb } = whiteForeground(png);
    for (const [name, point] of Object.entries(MASK_HOIST_PROBES)) {
        const offset = (png.width * point.y + point.x) * 3;
        const expected = name === "inside" ? [0, 0, 255] : [255, 255, 255];
        assert.deepEqual([rgb[offset], rgb[offset + 1], rgb[offset + 2]], expected, `${label}: ${name} probe`);
    }
}

/**
 * Builds one disposable Canvas document with a hoisted MovieClip mask, asserts its readback,
 * exports it, checks the hoisted comp, publishes it and compares the published clip with lottie-web.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the hoisted MovieClip case is recorded.
 */
async function runMaskHoistedMovieClipCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const hoistDir = join(maskDir, "hoist-mc");
    await Promise.all([
        mkdir(join(hoistDir, "lottie"), { recursive: true }),
        mkdir(join(hoistDir, "lottie-png"), { recursive: true }),
        mkdir(join(hoistDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(hoistDir, `${MASK_HOIST_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildHoistedMovieClipMaskFixtureCode(document.pathURI), "create hoisted MovieClip mask fixture"),
    );
    await writeFile(join(hoistDir, "fixture-readback.tsv"), `${readback}\n`);
    assertHoistedMovieClipMaskReadback(readback);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(hoistDir, "lottie") }),
        "export_lottie hoisted MovieClip mask",
    );
    assert.equal(exported.frameCount, MASK_HOIST_FRAMES);
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the hoisted MovieClip mask reports no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertHoistedMovieClipMaskJson(animation);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas hoisted MovieClip mask movie",
    );
    assert.equal(published.ok, true);
    const htmlPath = join(hoistDir, `${MASK_HOIST_DOCUMENT_NAME}.html`);
    assert.ok((await readFile(htmlPath).catch(() => null)) !== null, `publish wrote no HTML: ${htmlPath}`);
    const capture = await capturePublishedFrames(
        htmlPath,
        hoistDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_HOIST_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: hoistDir,
            renderedDir: join(hoistDir, "lottie-png"),
            differenceDir: join(hoistDir, "difference-png"),
            logPath,
            frameCount: MASK_HOIST_FRAMES,
        },
    );
    for (let frameIndex = 0; frameIndex < MASK_HOIST_FRAMES; frameIndex++) {
        assertHoistedMovieClipMaskFramePng(
            PNG.sync.read(await readFile(capture.framePaths[frameIndex])),
            `the published Canvas movie (frame ${frameIndex})`,
        );
        assertHoistedMovieClipMaskFramePng(
            PNG.sync.read(
                await readFile(join(hoistDir, "lottie-png", `frame-${String(frameIndex).padStart(2, "0")}.png`)),
            ),
            `the lottie-web render (frame ${frameIndex})`,
        );
    }
    await writeFile(
        join(hoistDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(
        `Hoisted MovieClip mask read back, exported and compared on ${MASK_HOIST_FRAMES} frames (${hoistDir}).`,
    );
}

export const MASK_STAGE_MOTION_DOCUMENT_NAME = "lottie-mask-stage-motion-smoke";
/** Exported frames of the stage Motion mask fixture. */
export const MASK_STAGE_MOTION_FRAMES = 4;
/** Blue masked rectangle on the stage. */
export const MASK_STAGE_MOTION_MASKED_RECT = { left: 20, top: 20, right: 520, bottom: 220 };
/** One-frame Graphic mask symbol's local rectangle. */
export const MASK_STAGE_MOTION_MASK_RECT = { left: 0, top: 0, right: 80, bottom: 60 };
/** Motion translation start pose. */
export const MASK_STAGE_MOTION_START = { x: 40, y: 60 };
/** Motion translation end pose. */
export const MASK_STAGE_MOTION_END = { x: 200, y: 60 };
/** Pixel probe offsets from the per-frame mask window's left edge. */
export const MASK_STAGE_MOTION_PROBES = { insideX: 40, outsideX: -10, y: 90 };

/**
 * Builds the stage Motion mask fixture: one Graphic instance on a mask layer moved by a
 * translation-only Motion span over a blue raw rectangle. The mask span is authored with
 * `createMotionObject` and per-property `Motion_X`/`Motion_Y` keys, as `MOTION_AUTHORING_JSFL` does.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildStageMotionMaskFixtureCode(pathURI) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected stage Motion mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
${MOTION_AUTHORING_JSFL}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10), LAST = ${MASK_STAGE_MOTION_FRAMES - 1};
        var MASKED = ${JSON.stringify(MASK_STAGE_MOTION_MASKED_RECT)};
        var SHAPE = ${JSON.stringify(MASK_STAGE_MOTION_MASK_RECT)};
        var START = ${JSON.stringify(MASK_STAGE_MOTION_START)};
        var END = ${JSON.stringify(MASK_STAGE_MOTION_END)};
        /** Finds one layer by name in a timeline, or throws.
         * @param timeline Timeline holding the layer.
         * @param layerName Layer name.
         * @returns The named layer.
         */
        function layerByName(timeline, layerName) {
            var index = timelineLayer(timeline, layerName);
            if (index < 0) throw new Error("fixture layer missing: " + layerName);
            return timeline.layers[index];
        }
        /** Reads the post-restore fixture rows.
         * @returns Tab-delimited layer, symbol, pose and document rows.
         */
        var readFixtureRows = function () {
            var stage = doc.getTimeline(), rows = [];
            var maskLayer = layerByName(stage, "mask_shape");
            var maskedLayer = layerByName(stage, "masked_shape");
            rows.push(["layer", "mask_shape", String(maskLayer.layerType), "",
                String(maskLayer.frames[0].elements.length), String(maskLayer.frames.length)].join(TAB));
            rows.push(["layer", "masked_shape", String(maskedLayer.layerType),
                maskedLayer.parentLayer ? String(maskedLayer.parentLayer.name) : "",
                String(maskedLayer.frames[0].elements.length), String(maskedLayer.frames.length)].join(TAB));
            var maskElement = maskLayer.frames[0].elements[0];
            var innerItem = maskElement.libraryItem, inner = innerItem.timeline;
            rows.push(["symbol", String(innerItem.name), String(innerItem.itemType),
                String(inner.frameCount), solidHull(inner.layers[0].frames[0].elements[0])].join(TAB));
            var maskedElement = maskedLayer.frames[0].elements[0];
            rows.push(["masked", solidHull(maskedElement), String(maskedElement.elementType)].join(TAB));
            for (var frameIndex = 0; frameIndex <= LAST; frameIndex++) {
                stage.currentFrame = frameIndex;
                var frame = maskLayer.frames[frameIndex];
                var element = frame.elements[0];
                rows.push(["pose", String(frameIndex), String(element.x), String(element.y),
                    String(frame.tweenType), String(frame.startFrame), String(frame.duration)].join(TAB));
            }
            stage.currentFrame = 0;
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height),
                String(doc.type), String(stage.frameCount)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            var inner = openItem("graphic", "g_mask_inner");
            inner.currentLayer = 0;
            inner.currentFrame = 0;
            drawRect(SHAPE, "#00FF00");
            doc.exitEditMode();
            var stage = doc.getTimeline();
            stage.currentLayer = 0;
            stage.currentFrame = 0;
            stage.layers[0].name = "masked_shape";
            drawRect(MASKED, "#0000FF");
            stage.currentLayer = timelineLayer(stage, "masked_shape");
            stage.currentFrame = LAST;
            stage.insertKeyframe(LAST);
            stage.currentFrame = 0;
            stage.addNewLayer("mask_shape", "mask", true);
            stage.layers[timelineLayer(stage, "masked_shape")].layerType = "masked";
            var maskIndex = timelineLayer(stage, "mask_shape");
            stage.currentLayer = maskIndex;
            stage.currentFrame = 0;
            doc.selectNone();
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, "g_mask_inner")) throw new Error("mask instance not placed");
            var startElement = stage.layers[maskIndex].frames[0].elements[0];
            startElement.x = START.x;
            startElement.y = START.y;
            stage.currentLayer = maskIndex;
            stage.currentFrame = LAST;
            stage.insertKeyframe(LAST);
            stage.layers[maskIndex].frames[LAST].elements[0].x = END.x;
            stage.layers[maskIndex].frames[LAST].elements[0].y = END.y;
            stage.currentLayer = maskIndex;
            stage.currentFrame = 0;
            doc.selection = [];
            stage.createMotionObject(0, LAST + 1);
            authorMotion(stage, maskIndex, { Motion_X: [0, END.x - START.x], Motion_Y: [0, END.y - START.y] }, 0, LAST);
            stage.currentFrame = 0;
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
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
        doc.selectNone();
        return readFixtureRows();
    })()`;
}

/**
 * Asserts the stage Motion mask readback: one Graphic mask symbol, a Motion span over every frame
 * with a translation-only pose, and the moving pose values.
 * @param {string} readback Tab-delimited fixture readback.
 * @returns {{ lefts: number[], poses: string[][] }} Per-frame window left edges and pose rows.
 */
export function assertStageMotionMaskReadback(readback) {
    const rows = readbackRows(readback);
    const document = rows("document")[0];
    assert.ok(document, "the stage Motion fixture document reads back");
    assert.equal(document[1]?.toUpperCase(), "#FFFFFF");
    assert.equal(document[2], String(WIDTH));
    assert.equal(document[3], String(HEIGHT));
    assert.equal(document[4], "htmlcanvas");
    assert.equal(Number(document[5]), MASK_STAGE_MOTION_FRAMES);
    const maskLayer = rows("layer").find((row) => row[1] === "mask_shape");
    const maskedLayer = rows("layer").find((row) => row[1] === "masked_shape");
    assert.ok(maskLayer && maskedLayer, "both stage layers read back");
    assert.equal(maskLayer[2], "mask");
    assert.equal(maskedLayer[2], "masked");
    assert.equal(maskedLayer[3], "mask_shape");
    assert.equal(maskLayer[4], "1");
    assert.equal(maskLayer[5], String(MASK_STAGE_MOTION_FRAMES), "the mask layer holds every frame");
    assert.equal(maskedLayer[5], String(MASK_STAGE_MOTION_FRAMES), "the masked layer holds every frame");
    const symbol = rows("symbol")[0];
    assert.ok(symbol, "the mask symbol reads back");
    assert.equal(symbol[1], "g_mask_inner");
    assert.equal(symbol[2], "graphic");
    assert.equal(symbol[3], "1");
    assert.ok(
        sameRect(rowRectAt(String(symbol[4]).split(","), 0), MASK_STAGE_MOTION_MASK_RECT, 0.05),
        "the mask symbol's rectangle reads back",
    );
    const poses = rows("pose");
    assert.equal(poses.length, MASK_STAGE_MOTION_FRAMES, "every exported frame has a pose row");
    for (const [index, pose] of poses.entries()) {
        assert.equal(pose[1], String(index), `pose ${index} is the frame index`);
        assert.equal(pose[4], "motion object", `pose ${index} stays in the Motion span`);
        if (index === MASK_STAGE_MOTION_FRAMES - 1) {
            assert.equal(pose[5], String(MASK_STAGE_MOTION_FRAMES - 1), "the terminal pose is its own keyframe");
            assert.equal(pose[6], "1", "the terminal pose has its own duration");
        } else {
            assert.equal(pose[5], "0", `pose ${index} shares the span start`);
            assert.equal(pose[6], String(MASK_STAGE_MOTION_FRAMES - 1), `pose ${index} keeps the span duration`);
        }
    }
    assert.ok(Math.abs(Number(poses[0][2]) - MASK_STAGE_MOTION_START.x) <= 1, "the start pose x reads back");
    assert.ok(
        Math.abs(Number(poses[MASK_STAGE_MOTION_FRAMES - 1][2]) - MASK_STAGE_MOTION_END.x) <= 1,
        "the terminal pose x reads back",
    );
    const lefts = poses.map((pose) => Number(pose[2]) + MASK_STAGE_MOTION_MASK_RECT.left);
    return { lefts, poses };
}

/**
 * Asserts the exported stage mask is one animated additive path with one key per frame.
 * @param {LottieAnimation} animation Exported Lottie JSON.
 * @param {{ lefts: number[] }} poses Readback window left edges.
 * @returns {void}
 */
export function assertStageMotionMaskJson(animation, poses) {
    assert.equal(animation.layers.length, 1, "the stage mask layer emits no drawable layer");
    const layer = animation.layers[0];
    assert.equal(layer.hasMask, true);
    const masks = layer.masksProperties ?? [];
    assert.equal(masks.length, 1);
    assert.equal(masks[0].mode, "a");
    assert.equal(masks[0].pt.a, 1, "the Motion mask writes per-frame keys");
    const keys = /** @type {PathKey[]} */ (masks[0].pt.k);
    assert.equal(keys.length, MASK_STAGE_MOTION_FRAMES + 1);
    assert.deepEqual(
        keys.slice(0, MASK_STAGE_MOTION_FRAMES).map((key) => key.t),
        Array.from({ length: MASK_STAGE_MOTION_FRAMES }, (_, frame) => frame),
    );
    for (const [index, key] of keys.slice(0, MASK_STAGE_MOTION_FRAMES).entries()) {
        assert.ok(
            Math.abs(pathBounds(key.s[0]).left - poses.lefts[index]) <= 1,
            `mask key ${index} follows the sampled pose`,
        );
        assert.equal(key.h, 1, `mask key ${index} is a hold`);
    }
}

/**
 * Asserts one captured stage Motion mask frame at its per-frame window edges.
 * @param {PNG} png Decoded PNG.
 * @param {string} label Capture label.
 * @param {number} left Mask window's left edge.
 * @returns {void}
 */
export function assertStageMotionMaskFramePng(png, label, left) {
    const { rgb } = whiteForeground(png);
    const insideX = Math.round(left + MASK_STAGE_MOTION_PROBES.insideX);
    const outsideX = Math.round(left + MASK_STAGE_MOTION_PROBES.outsideX);
    const y = MASK_STAGE_MOTION_PROBES.y;
    /** Reads one composited pixel.
     * @param {number} x Column.
     * @returns {number[]} RGB.
     */
    const pixel = (x) => {
        const offset = (png.width * y + x) * 3;
        return [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
    };
    assert.deepEqual(pixel(insideX), [0, 0, 255], `${label}: the moving window shows the masked content`);
    assert.deepEqual(pixel(outsideX), [255, 255, 255], `${label}: outside the moving window stays white`);
}

/**
 * Builds one disposable Canvas document with a stage Motion mask, asserts its readback, exports it,
 * checks the per-frame mask keys, publishes it and compares the published clip with lottie-web.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the stage Motion mask case is recorded.
 */
async function runMaskStageMotionCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const motionDir = join(maskDir, "stage-motion");
    await Promise.all([
        mkdir(join(motionDir, "lottie"), { recursive: true }),
        mkdir(join(motionDir, "lottie-png"), { recursive: true }),
        mkdir(join(motionDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(motionDir, `${MASK_STAGE_MOTION_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildStageMotionMaskFixtureCode(document.pathURI), "create stage Motion mask fixture"),
    );
    await writeFile(join(motionDir, "fixture-readback.tsv"), `${readback}\n`);
    const poses = assertStageMotionMaskReadback(readback);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(motionDir, "lottie") }),
        "export_lottie stage Motion mask",
    );
    assert.equal(exported.frameCount, MASK_STAGE_MOTION_FRAMES);
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the stage Motion mask reports no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertStageMotionMaskJson(animation, poses);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas stage Motion mask movie",
    );
    assert.equal(published.ok, true);
    const htmlPath = join(motionDir, `${MASK_STAGE_MOTION_DOCUMENT_NAME}.html`);
    assert.ok((await readFile(htmlPath).catch(() => null)) !== null, `publish wrote no HTML: ${htmlPath}`);
    const capture = await capturePublishedFrames(
        htmlPath,
        motionDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_STAGE_MOTION_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: motionDir,
            renderedDir: join(motionDir, "lottie-png"),
            differenceDir: join(motionDir, "difference-png"),
            logPath,
            frameCount: MASK_STAGE_MOTION_FRAMES,
        },
    );
    for (let frameIndex = 0; frameIndex < MASK_STAGE_MOTION_FRAMES; frameIndex++) {
        assertStageMotionMaskFramePng(
            PNG.sync.read(await readFile(capture.framePaths[frameIndex])),
            `the published Canvas movie (frame ${frameIndex})`,
            poses.lefts[frameIndex],
        );
        assertStageMotionMaskFramePng(
            PNG.sync.read(
                await readFile(join(motionDir, "lottie-png", `frame-${String(frameIndex).padStart(2, "0")}.png`)),
            ),
            `the lottie-web render (frame ${frameIndex})`,
            poses.lefts[frameIndex],
        );
    }
    await writeFile(
        join(motionDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                poses: poses.poses,
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(
        `Stage Motion mask read back, exported and compared on ${MASK_STAGE_MOTION_FRAMES} frames (${motionDir}).`,
    );
}

export const MASK_MULTIPLE_DOCUMENT_NAME = "lottie-mask-multiple-smoke";
/** Exported frames of the multiple-pair mask fixture. */
export const MASK_MULTIPLE_FRAMES = 2;
/**
 * One static mask stack per entry: a mask window over one masked raw rectangle. The first two are
 * independent pairs; the last two share the third mask layer (one mask over two masked layers).
 * Stack order is top to bottom in the document.
 * @type {{ maskName: string, maskedName: string, mask: Rect, masked: Rect, color: string }[]}
 */
export const MASK_MULTIPLE_STACK = [
    {
        maskName: "mask_a",
        maskedName: "masked_a",
        mask: { left: 40, top: 40, right: 180, bottom: 160 },
        masked: { left: 20, top: 20, right: 200, bottom: 180 },
        color: "#0000FF",
    },
    {
        maskName: "mask_b",
        maskedName: "masked_b",
        mask: { left: 220, top: 40, right: 360, bottom: 160 },
        masked: { left: 200, top: 20, right: 380, bottom: 180 },
        color: "#FF0000",
    },
    {
        maskName: "mask_c",
        maskedName: "masked_c1",
        mask: { left: 40, top: 220, right: 360, bottom: 340 },
        masked: { left: 20, top: 200, right: 200, bottom: 360 },
        color: "#00AA00",
    },
    {
        maskName: "mask_c",
        maskedName: "masked_c2",
        mask: { left: 40, top: 220, right: 360, bottom: 340 },
        masked: { left: 210, top: 200, right: 380, bottom: 360 },
        color: "#FF00FF",
    },
];
/**
 * One covered probe inside each mask window and one on the same masked shape outside the window.
 * The fill is the masked layer's solid color, which the published and lottie-web probes expect.
 * @type {{ label: string, fill: string, inside: Point, clipped: Point }[]}
 */
export const MASK_MULTIPLE_PROBES = [
    { label: "a", fill: "#0000FF", inside: { x: 80, y: 80 }, clipped: { x: 30, y: 30 } },
    { label: "b", fill: "#FF0000", inside: { x: 260, y: 80 }, clipped: { x: 370, y: 30 } },
    { label: "c1", fill: "#00AA00", inside: { x: 80, y: 280 }, clipped: { x: 30, y: 210 } },
    { label: "c2", fill: "#FF00FF", inside: { x: 300, y: 280 }, clipped: { x: 370, y: 210 } },
];

/**
 * Builds one disposable Canvas document with three mask stacks: two independent pairs and one mask
 * over two masked layers, all static. Every layer draws its one shape at frame 0.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildMultipleMaskFixtureCode(pathURI) {
    // The document stack top to bottom: each mask layer once, directly above its masked layers.
    /** @type {{ name: string, type: string, rect: Rect, color: string }[]} */
    const topDown = [];
    for (const entry of MASK_MULTIPLE_STACK) {
        if (!topDown.some((layer) => layer.name === entry.maskName)) {
            topDown.push({ name: entry.maskName, type: "mask", rect: entry.mask, color: "#00FF00" });
        }
        topDown.push({ name: entry.maskedName, type: "normal", rect: entry.masked, color: entry.color });
    }
    // Layers are built bottom to top: each new layer is inserted above the previous one.
    const buildOrder = [...topDown].reverse();
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected multiple mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var timeline = doc.getTimeline(), operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10), FRAMES = ${MASK_MULTIPLE_FRAMES};
        var BUILD = ${JSON.stringify(buildOrder)};
        /** Extends one stage layer to the exported frame count.
         * @param layerName Layer name.
         * @returns Nothing.
         */
        function holdLayer(layerName) {
            var live = doc.getTimeline(), index = findLayer(layerName);
            var frames = live.layers[index].frames.length;
            live.currentLayer = index;
            if (frames < FRAMES) live.insertFrames(FRAMES - frames, false, 0);
        }
        /** Reads the post-restore fixture rows; the caller runs it after the toolbar restore.
         * @returns Tab-delimited layer, shape and document rows.
         */
        var readFixtureRows = function () {
            var stage = doc.getTimeline(), rows = [];
            for (var index = 0; index < stage.layers.length; index++) {
                var layer = stage.layers[index];
                var parentName = "";
                try {
                    parentName = layer.parentLayer ? String(layer.parentLayer.name) : "";
                } catch (parentError) {
                    parentName = "unreadable";
                }
                rows.push(["layer", index, layer.name, String(layer.layerType), parentName,
                    String(layer.frames.length)].join(TAB));
                var element = layer.frames[0] && layer.frames[0].elements ? layer.frames[0].elements[0] : null;
                var bounds = shapeBounds(layer.name, element);
                var contour = solidContour(element, layer.name);
                rows.push(["shape", layer.name, bounds.left, bounds.top, bounds.right, bounds.bottom,
                    edgeCount(contour, layer.name), String(contour.fill.style),
                    String(contour.fill.color)].join(TAB));
            }
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
            timeline.layers[0].name = BUILD[0].name;
            drawRect(BUILD[0].rect, BUILD[0].color);
            for (var buildIndex = 1; buildIndex < BUILD.length; buildIndex++) {
                var entry = BUILD[buildIndex], live = doc.getTimeline();
                live.currentLayer = findLayer(BUILD[buildIndex - 1].name);
                live.currentFrame = 0;
                live.addNewLayer(entry.name, entry.type, true);
                var addedIndex = findLayer(entry.name);
                if (addedIndex < 0) throw new Error("mask layer was not inserted: " + entry.name);
                live.currentLayer = addedIndex;
                live.currentFrame = 0;
                drawRect(entry.rect, entry.color);
            }
            // Animate does not mark the layer below a new mask as masked; set every masked layer here,
            // top down, because a layer only accepts "masked" when the layer above is a mask or masked layer.
            for (var markIndex = BUILD.length - 1; markIndex >= 0; markIndex--) {
                if (BUILD[markIndex].type !== "mask") {
                    timeline.layers[findLayer(BUILD[markIndex].name)].layerType = "masked";
                }
            }
            for (var holdIndex = 0; holdIndex < BUILD.length; holdIndex++) holdLayer(BUILD[holdIndex].name);
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
                // setCustomFill/setCustomStroke act on the current selection (docs/animate-quirks.md).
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
        timeline = doc.getTimeline();
        var selectionIndex = findLayer("masked_a");
        timeline.currentLayer = selectionIndex;
        timeline.currentFrame = 0;
        doc.selectNone();
        doc.selection = [timeline.layers[selectionIndex].frames[0].elements[0]];
        if (!doc.selection || doc.selection.length !== 1) {
            throw new Error("multiple mask fixture selection readback differs");
        }
        return result;
    })()`;
}

/**
 * Tells whether one point lies inside a rectangle (edges inclusive).
 * @param {Rect} rect Rectangle to test.
 * @param {Point} point Tested point.
 * @returns {boolean} True inside the rectangle.
 */
function insideRect(rect, point) {
    return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

/**
 * Asserts the multiple-pair mask readback: layer order, types, parent stacks, frame count and every
 * drawn shape's bounds and fill, before any export spends a live run.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {void}
 */
export function assertMultipleMaskReadback(readback) {
    const rows = readbackRows(readback);
    const documentRow = rows("document")[0];
    assert.ok(documentRow, "the multiple mask fixture document reads back");
    assert.equal(documentRow[1]?.toUpperCase(), "#FFFFFF", "the fixture background reads back white");
    assert.equal(documentRow[2], String(WIDTH), "the fixture stage width reads back");
    assert.equal(documentRow[3], String(HEIGHT), "the fixture stage height reads back");
    const layers = rows("layer");
    assert.deepEqual(
        layers.map((row) => row[2]),
        ["mask_a", "masked_a", "mask_b", "masked_b", "mask_c", "masked_c1", "masked_c2"],
        "the fixture layers stack top to bottom",
    );
    /** @type {Record<string, string>} */
    const expectedParents = {
        mask_a: "",
        masked_a: "mask_a",
        mask_b: "",
        masked_b: "mask_b",
        mask_c: "",
        masked_c1: "mask_c",
        masked_c2: "mask_c",
    };
    /** @type {Record<string, string>} */
    const expectedTypes = {
        mask_a: "mask",
        masked_a: "masked",
        mask_b: "mask",
        masked_b: "masked",
        mask_c: "mask",
        masked_c1: "masked",
        masked_c2: "masked",
    };
    for (const layer of layers) {
        const name = layer[2];
        assert.equal(layer[3], expectedTypes[name], `${name} reads back its layer type`);
        assert.equal(layer[4], expectedParents[name], `${name} reads back its parent`);
        assert.equal(layer[5], String(MASK_MULTIPLE_FRAMES), `${name} holds every exported frame`);
    }
    for (const entry of [
        MASK_MULTIPLE_STACK[0],
        MASK_MULTIPLE_STACK[1],
        MASK_MULTIPLE_STACK[2],
        MASK_MULTIPLE_STACK[3],
    ]) {
        const maskRow = rows("shape").find((row) => row[1] === entry.maskName);
        const maskedRow = rows("shape").find((row) => row[1] === entry.maskedName);
        assert.ok(maskRow && maskedRow, `${entry.maskedName} and its mask read back`);
        assert.ok(
            sameRect(rowRectAt(maskRow, 2), entry.mask, 0.01),
            `${entry.maskName} bounds read back as ${JSON.stringify(rowRectAt(maskRow, 2))}`,
        );
        assert.equal(maskRow[6], "4", `${entry.maskName} is one closed rectangle`);
        assert.equal(maskRow[7], "solid", `${entry.maskName} fill is solid`);
        assert.ok(
            sameRect(rowRectAt(maskedRow, 2), entry.masked, 0.01),
            `${entry.maskedName} bounds read back as ${JSON.stringify(rowRectAt(maskedRow, 2))}`,
        );
        assert.equal(maskedRow[6], "4", `${entry.maskedName} is one closed rectangle`);
        assert.equal(maskedRow[7], "solid", `${entry.maskedName} fill is solid`);
        assert.equal(maskedRow[8]?.toLowerCase(), entry.color.toLowerCase(), `${entry.maskedName} keeps its fill`);
    }
}

/**
 * Pre-checks every pixel probe against the readback rectangles before a live capture is spent:
 * each inside probe must be covered by its mask and content, each clipped probe by content only.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {void}
 */
export function assertMultipleMaskProbes(readback) {
    const rows = readbackRows(readback);
    for (const probe of MASK_MULTIPLE_PROBES) {
        const entry = MASK_MULTIPLE_STACK.find((candidate) => candidate.maskedName === `masked_${probe.label}`);
        assert.ok(entry, `probe ${probe.label} names a fixture stack`);
        const maskRow = rows("shape").find((row) => row[1] === entry.maskName);
        const maskedRow = rows("shape").find((row) => row[1] === entry.maskedName);
        assert.ok(maskRow && maskedRow, `${entry.maskedName} has mask and content rows`);
        const maskRect = rowRectAt(maskRow, 2);
        const maskedRect = rowRectAt(maskedRow, 2);
        assert.ok(insideRect(maskRect, probe.inside), `probe ${probe.label} lies inside its mask window`);
        assert.ok(insideRect(maskedRect, probe.inside), `probe ${probe.label} lies on its masked shape`);
        assert.ok(insideRect(maskedRect, probe.clipped), `probe ${probe.label} clipped point lies on content`);
        assert.ok(!insideRect(maskRect, probe.clipped), `probe ${probe.label} clipped point leaves the window`);
    }
}

/**
 * Asserts one captured multiple-mask frame: every window shows its own color, and each masked shape
 * is clipped outside its window.
 * @param {import("pngjs").PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
 * @returns {void}
 */
export function assertMultipleMaskFramePng(png, label) {
    const { rgb } = whiteForeground(png);
    /**
     * Reads one probe pixel.
     * @param {Point} point Probe point.
     * @returns {number[]} RGB triplet.
     */
    const at = (point) => {
        const offset = (png.width * point.y + point.x) * 3;
        return [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
    };
    /**
     * Converts one hex color to an RGB triplet.
     * @param {string} hex Color like "#0000FF".
     * @returns {number[]} RGB triplet.
     */
    const rgbOf = (hex) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
    for (const probe of MASK_MULTIPLE_PROBES) {
        assert.deepEqual(at(probe.inside), rgbOf(probe.fill), `${label} covers probe ${probe.label}`);
        assert.deepEqual(at(probe.clipped), [255, 255, 255], `${label} clips probe ${probe.label}`);
    }
}

/**
 * Asserts the exported multiple-pair masks: one Lottie layer per masked shape, each carrying its
 * stack's static window (the two layers under mask_c share that window).
 * @param {LottieAnimation} animation Exported Lottie JSON.
 * @returns {void}
 */
export function assertMultipleMaskJson(animation) {
    assert.equal(animation.layers.length, 4, "one Lottie layer per masked shape");
    const expectedMasks = [
        MASK_MULTIPLE_STACK[0].mask,
        MASK_MULTIPLE_STACK[1].mask,
        MASK_MULTIPLE_STACK[2].mask,
        MASK_MULTIPLE_STACK[2].mask,
    ];
    for (const [index, layer] of animation.layers.entries()) {
        assert.equal(layer.hasMask, true, `layer ${index} carries hasMask`);
        const property = layer.masksProperties[0];
        assert.equal(property.pt.a, 0, `layer ${index} mask is static`);
        assert.ok(
            sameRect(pathBounds(property.pt.k), expectedMasks[index], 1),
            `layer ${index} mask matches its window`,
        );
        const content = /** @type {ShapeItem[]} */ (shapeItems(layer)).find((item) => item.ty === "sh");
        assert.ok(content, `layer ${index} keeps its contour`);
        const contentPath = content.ks.a === 0 ? content.ks.k : content.ks.k[0].s[0];
        assert.ok(
            sameRect(pathBounds(contentPath), MASK_MULTIPLE_STACK[index].masked, 1),
            `layer ${index} content matches its masked rectangle`,
        );
    }
}

/**
 * Builds one disposable Canvas document with two independent mask pairs and one mask over two
 * masked layers, asserts its readback and probes, exports it, checks the per-layer masks, publishes
 * it, and compares the published clip with lottie-web on every frame.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the multiple-pair case is recorded.
 */
async function runMaskMultipleCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const multipleDir = join(maskDir, "multiple");
    await Promise.all([
        mkdir(join(multipleDir, "lottie"), { recursive: true }),
        mkdir(join(multipleDir, "lottie-png"), { recursive: true }),
        mkdir(join(multipleDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(multipleDir, `${MASK_MULTIPLE_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildMultipleMaskFixtureCode(document.pathURI), "create multiple stage mask fixture"),
    );
    await writeFile(join(multipleDir, "fixture-readback.tsv"), `${readback}\n`);
    assertMultipleMaskReadback(readback);
    assertMultipleMaskProbes(readback);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(multipleDir, "lottie") }),
        "export_lottie multiple stage masks",
    );
    assert.equal(exported.frameCount, MASK_MULTIPLE_FRAMES, "the multiple mask fixture exports every frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported mask stacks report no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertMultipleMaskJson(animation);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas multiple mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(multipleDir, `${MASK_MULTIPLE_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        multipleDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_MULTIPLE_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: multipleDir,
            renderedDir: join(multipleDir, "lottie-png"),
            differenceDir: join(multipleDir, "difference-png"),
            logPath,
            frameCount: MASK_MULTIPLE_FRAMES,
        },
    );
    for (const frame of [0, MASK_MULTIPLE_FRAMES - 1]) {
        assertMultipleMaskFramePng(
            PNG.sync.read(await readFile(capture.framePaths[frame])),
            `the published Canvas movie (frame ${frame})`,
        );
        assertMultipleMaskFramePng(
            PNG.sync.read(
                await readFile(join(multipleDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`)),
            ),
            `the lottie-web render (frame ${frame})`,
        );
    }
    await writeFile(
        join(multipleDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(
        `Two independent masks and one mask over two masked layers read back, exported and compared on ${MASK_MULTIPLE_FRAMES} frames (${multipleDir}).`,
    );
}

export const MASK_MULTI_DOCUMENT_NAME = "lottie-mask-multi-contour-smoke";
/** Exported frames of the multi-contour mask fixture. */
export const MASK_MULTI_FRAMES = 2;
/** Large blue masked rectangle behind the multi-contour mask shape. */
export const MASK_MULTI_MASKED_RECT = { left: 40, top: 40, right: 500, bottom: 360 };
/** Ring outer filled rectangle. */
export const MASK_MULTI_RING_RECT = { left: 80, top: 70, right: 220, bottom: 210 };
/** Ring hole (an interior no-fill contour inside the ring). */
export const MASK_MULTI_HOLE_RECT = { left: 110, top: 100, right: 190, bottom: 180 };
/** First disjoint filled rectangle of the same mask shape. */
export const MASK_MULTI_RECT_A = { left: 270, top: 70, right: 420, bottom: 150 };
/** Second disjoint filled rectangle of the same mask shape. */
export const MASK_MULTI_RECT_B = { left: 270, top: 190, right: 420, bottom: 270 };
/**
 * Pixel probes: the ring band and both disjoint fills show the blue masked shape, the hole and the
 * area outside every window stay white.
 * @type {{ band: Point, hole: Point, rectA: Point, rectB: Point, outside: Point }}
 */
export const MASK_MULTI_PROBES = {
    band: { x: 90, y: 80 },
    hole: { x: 150, y: 140 },
    rectA: { x: 300, y: 100 },
    rectB: { x: 300, y: 220 },
    outside: { x: 240, y: 300 },
};

/**
 * Builds the multi-contour static mask fixture: one raw mask shape holding a ring (filled outer
 * contour plus an interior no-fill hole) and two disjoint filled rectangles, over one large blue
 * rectangle. The whole shape is one drawingLayer path whose hole contour is wound against its
 * parent, which keeps the mask layer at one raw-shape element; the readback asserts the interior
 * no-fill contour before export, so a missing hole fails the fixture early.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildMultiContourMaskFixtureCode(pathURI) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected multi-contour mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var timeline = doc.getTimeline(), operationError = null, restoreError = null, notes = [];
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10), FRAMES = ${MASK_MULTI_FRAMES};
        /** Extends one stage layer to the exported frame count.
         * @param layerName Layer name.
         * @returns Nothing.
         */
        function holdLayer(layerName) {
            var live = doc.getTimeline(), index = findLayer(layerName);
            var frames = live.layers[index].frames.length;
            live.currentLayer = index;
            if (frames < FRAMES) live.insertFrames(FRAMES - frames, false, 0);
        }
        /** Adds one clockwise (filled) rectangle contour to a drawingLayer path.
         * @param path DrawingLayer path.
         * @param rect Authored rectangle.
         * @returns Nothing.
         */
        function addFilledRectContour(path, rect) {
            path.addPoint(rect.left, rect.top);
            path.addPoint(rect.right, rect.top);
            path.addPoint(rect.right, rect.bottom);
            path.addPoint(rect.left, rect.bottom);
            path.close();
        }
        /** Adds one counter-clockwise (hole) rectangle contour to a drawingLayer path.
         * A contour wound against its parent reads back as an interior noFill hole.
         * @param path DrawingLayer path.
         * @param rect Authored rectangle.
         * @returns Nothing.
         */
        function addHoleRectContour(path, rect) {
            path.addPoint(rect.left, rect.top);
            path.addPoint(rect.left, rect.bottom);
            path.addPoint(rect.right, rect.bottom);
            path.addPoint(rect.right, rect.top);
            path.close();
        }
        /** Reads the bounds of one contour's half-edges.
         * @param contour Interior contour.
         * @param label Failure label.
         * @returns Bounds and edge count.
         */
        function contourBounds(contour, label) {
            var edge = contour.getHalfEdge(), firstId = edge && edge.id, guard = 0;
            var left = null, top = null, right = null, bottom = null, edges = 0;
            while (edge && guard++ < 128) {
                var vertex = edge.getVertex();
                edges++;
                if (left === null || vertex.x < left) left = vertex.x;
                if (top === null || vertex.y < top) top = vertex.y;
                if (right === null || vertex.x > right) right = vertex.x;
                if (bottom === null || vertex.y > bottom) bottom = vertex.y;
                edge = edge.getNext();
                if (edge && String(edge.id) === String(firstId)) break;
            }
            if (!edge || String(edge.id) !== String(firstId)) throw new Error(label + " contour did not close");
            return { left: left, top: top, right: right, bottom: bottom, edges: edges };
        }
        /** Reads the post-restore fixture rows; the caller runs it after the toolbar restore.
         * @returns Tab-delimited layer, mask and masked rows.
         */
        var readFixtureRows = function () {
            var stage = doc.getTimeline(), rows = [], layerNames = ["mask_layer", "masked_layer"], indices = [];
            for (var nameIndex = 0; nameIndex < layerNames.length; nameIndex++) {
                var layerName = layerNames[nameIndex], index = findLayer(layerName);
                var layer = index < 0 ? null : stage.layers[index];
                if (!layer) throw new Error("fixture layer missing: " + layerName);
                indices[nameIndex] = index;
                var parentName = "";
                try {
                    parentName = layer.parentLayer ? String(layer.parentLayer.name) : "";
                } catch (parentError) {
                    parentName = "unreadable";
                }
                rows.push(["layer", index, layerName, String(layer.layerType), parentName,
                    layer.frames[0].elements.length, String(layer.frames.length)].join(TAB));
            }
            var maskIndex = indices[0], maskFrame = stage.layers[maskIndex].frames[0];
            // Record every element and every interior contour, so an extra element or a dropped
            // contour is visible in fixture-readback.tsv before the Node-side assertions.
            rows.push(["elements", maskFrame.elements.length, notes.join(",")].join(TAB));
            for (var elementIndex = 0; elementIndex < maskFrame.elements.length; elementIndex++) {
                var element = maskFrame.elements[elementIndex];
                rows.push(["element", elementIndex, String(element.elementType),
                    String(element.instanceType || ""), String(element.isDrawingObject === true),
                    String(element.contours ? "contours" : (element.shape ? "shape" : "none"))].join(TAB));
                var elementShape = element.contours ? element : element.shape;
                if (!elementShape || !elementShape.contours) continue;
                for (var contourIndex = 0; contourIndex < elementShape.contours.length; contourIndex++) {
                    var contour = elementShape.contours[contourIndex];
                    if (!contour.interior) continue;
                    var style = contour.fill ? String(contour.fill.style) : "";
                    var bounds = contourBounds(contour, "mask contour " + contourIndex);
                    rows.push(["contour", elementIndex, contourIndex, String(contour.interior), style,
                        bounds.left, bounds.top, bounds.right, bounds.bottom, String(bounds.edges)].join(TAB));
                }
            }
            var maskedElement = stage.layers[indices[1]].frames[0].elements[0];
            var maskedBounds = shapeBounds("masked shape", maskedElement);
            var maskedContour = solidContour(maskedElement, "masked shape");
            rows.push(["masked", maskedBounds.left, maskedBounds.top, maskedBounds.right, maskedBounds.bottom,
                edgeCount(maskedContour, "masked shape"), String(maskedContour.fill.style),
                String(maskedContour.fill.color)].join(TAB));
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height),
                String(doc.type)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
            timeline.layers[0].name = "masked_layer";
            drawRect(${JSON.stringify(MASK_MULTI_MASKED_RECT)}, "${MASKED_COLOR}");
            timeline.currentLayer = findLayer("masked_layer");
            timeline.currentFrame = 0;
            timeline.addNewLayer("mask_layer", "mask", true);
            timeline.layers[findLayer("masked_layer")].layerType = "masked";
            timeline.currentLayer = findLayer("mask_layer");
            timeline.currentFrame = 0;
            // One drawingLayer path holds the whole mask shape, so the mask layer keeps one
            // raw-shape element: filled contours wound clockwise and the hole wound against its
            // parent (punch/union/crop are unavailable in Animate, docs/animate-quirks.md).
            doc.selectNone();
            fill.style = "solid";
            fill.color = "#00FF00";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            var maskPath = fl.drawingLayer.newPath();
            addFilledRectContour(maskPath, ${JSON.stringify(MASK_MULTI_RING_RECT)});
            maskPath.newContour();
            addHoleRectContour(maskPath, ${JSON.stringify(MASK_MULTI_HOLE_RECT)});
            maskPath.newContour();
            addFilledRectContour(maskPath, ${JSON.stringify(MASK_MULTI_RECT_A)});
            maskPath.newContour();
            addFilledRectContour(maskPath, ${JSON.stringify(MASK_MULTI_RECT_B)});
            maskPath.makeShape(false, true);
            notes.push("route=drawingLayer-path");
            doc.selectNone();
            holdLayer("mask_layer");
            holdLayer("masked_layer");
            timeline = doc.getTimeline();
            timeline.currentFrame = 0;
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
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
        timeline = doc.getTimeline();
        var selectionIndex = findLayer("masked_layer");
        timeline.currentLayer = selectionIndex;
        timeline.currentFrame = 0;
        doc.selectNone();
        doc.selection = [timeline.layers[selectionIndex].frames[0].elements[0]];
        if (!doc.selection || doc.selection.length !== 1) throw new Error("multi-contour mask selection readback differs");
        return result;
    })()`;
}

/**
 * Tells whether one point lies inside a rectangle (edges inclusive).
 * @param {Rect} rect Rectangle to test.
 * @param {Point} point Tested point.
 * @returns {boolean} True inside the rectangle.
 */
function insideRectRect(rect, point) {
    return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

/**
 * Asserts the multi-contour mask readback: one raw mask element with three filled contours and one
 * interior no-fill hole, the masked rectangle and the layer/parent rows.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {{ contours: object[], masked: Rect }} Parsed contour and masked bounds.
 */
export function assertMultiContourMaskReadback(readback) {
    const rows = readbackRows(readback);
    const documentRow = rows("document")[0];
    assert.ok(documentRow, "the multi-contour fixture document reads back");
    assert.equal(documentRow[1]?.toUpperCase(), "#FFFFFF", "the fixture background reads back white");
    assert.equal(documentRow[2], String(WIDTH), "the fixture stage width reads back");
    assert.equal(documentRow[3], String(HEIGHT), "the fixture stage height reads back");
    assert.equal(documentRow[4], "htmlcanvas", "the fixture is an HTML5 Canvas document");
    const layers = rows("layer");
    const maskLayer = layers.find((row) => row[2] === "mask_layer");
    const maskedLayer = layers.find((row) => row[2] === "masked_layer");
    assert.ok(maskLayer && maskedLayer, "both multi-contour mask layers are readable");
    assert.equal(Number(maskedLayer?.[1]), Number(maskLayer?.[1]) + 1, "the masked layer sits below the mask");
    assert.equal(maskLayer?.[3], "mask", "Animate reads the mask layer type");
    assert.equal(maskedLayer?.[3], "masked", "Animate reads the masked layer type");
    assert.equal(maskLayer?.[4], "", "the mask layer has no parent");
    assert.equal(maskedLayer?.[4], "mask_layer", "Animate reports masked_layer.parentLayer.name as mask_layer");
    assert.equal(maskLayer?.[5], "1", "the mask layer holds one raw shape");
    assert.equal(maskLayer?.[6], String(MASK_MULTI_FRAMES), "the mask layer holds every exported frame");
    assert.equal(maskedLayer?.[6], String(MASK_MULTI_FRAMES), "the masked layer holds every exported frame");
    const elementsRow = rows("elements")[0];
    assert.ok(elementsRow, "the mask layer element readback exists");
    assert.equal(elementsRow[1], "1", `the mask layer holds one element: ${JSON.stringify(rows("element"))}`);
    const element = rows("element")[0];
    assert.ok(element, "the mask element readback exists");
    assert.equal(element[2], "shape", `the mask element reads elementType shape: ${JSON.stringify(element)}`);
    assert.notEqual(element[5], "none", "the mask element exposes contours");
    const contours = rows("contour").map((row) => ({
        element: Number(row[1]),
        index: Number(row[2]),
        interior: row[3],
        style: row[4],
        rect: rowRectAt(row, 5),
        edges: Number(row[9]),
    }));
    assert.ok(
        contours.every((contour) => contour.element === 0),
        "every contour belongs to the one mask element",
    );
    const solids = contours.filter((contour) => contour.style === "solid");
    const holes = contours.filter((contour) => contour.style === "noFill");
    assert.equal(solids.length, 3, "the mask element holds three filled contours");
    assert.equal(holes.length, 1, "the mask element holds one interior no-fill hole");
    assert.ok(
        contours.every((contour) => contour.interior === "true"),
        "every mask contour reads interior=true",
    );
    assert.ok(
        sameRect(solids[0].rect, MASK_MULTI_RING_RECT, 0.05),
        `ring outer bounds read back as ${JSON.stringify(solids[0].rect)}`,
    );
    assert.ok(
        sameRect(holes[0].rect, MASK_MULTI_HOLE_RECT, 0.05),
        `ring hole bounds read back as ${JSON.stringify(holes[0].rect)}`,
    );
    const maskedRow = rows("masked")[0];
    assert.ok(maskedRow, "the masked rectangle reads back");
    const masked = rowRectAt(maskedRow, 1);
    assert.ok(sameRect(masked, MASK_MULTI_MASKED_RECT, 0.01), `masked bounds read back as ${JSON.stringify(masked)}`);
    assert.equal(maskedRow[6], "solid", "the masked fill is solid");
    return { contours, masked };
}

/**
 * Pre-checks every multi-contour pixel probe against the readback before a live capture is spent.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {void}
 */
export function assertMultiContourMaskProbes(readback) {
    const rows = readbackRows(readback);
    const contours = rows("contour").map((row) => ({ style: row[4], rect: rowRectAt(row, 5) }));
    const hole = contours.find((contour) => contour.style === "noFill");
    const rectA = contours.find((contour) => contour.style === "solid" && sameRect(contour.rect, MASK_MULTI_RECT_A, 1));
    const rectB = contours.find((contour) => contour.style === "solid" && sameRect(contour.rect, MASK_MULTI_RECT_B, 1));
    assert.ok(hole && rectA && rectB, "the readback names the hole and both disjoint fills");
    assert.ok(insideRectRect(rectA.rect, MASK_MULTI_PROBES.rectA), "rectA probe lies in the first disjoint fill");
    assert.ok(insideRectRect(rectB.rect, MASK_MULTI_PROBES.rectB), "rectB probe lies in the second disjoint fill");
    assert.ok(insideRectRect(hole.rect, MASK_MULTI_PROBES.hole), "the hole probe lies in the interior hole");
    assert.ok(!insideRectRect(rectA.rect, MASK_MULTI_PROBES.hole), "the hole probe is outside every fill");
    assert.ok(
        insideRectRect(
            rows("masked")[0] ? { left: 40, top: 40, right: 500, bottom: 360 } : MASK_MULTI_MASKED_RECT,
            MASK_MULTI_PROBES.outside,
        ),
        "the outside probe lies on the masked rectangle",
    );
}

/**
 * Asserts one captured multi-contour frame: the ring band and both disjoint fills show the blue
 * masked shape, while the hole and the outside probe stay white.
 * @param {import("pngjs").PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
 * @returns {void}
 */
export function assertMultiContourMaskFramePng(png, label) {
    const { rgb } = whiteForeground(png);
    /**
     * Reads one probe pixel.
     * @param {Point} point Probe point.
     * @returns {number[]} RGB triplet.
     */
    const at = (point) => {
        const offset = (png.width * point.y + point.x) * 3;
        return [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
    };
    const blue = [0, 0, 255];
    const white = [255, 255, 255];
    assert.deepEqual(at(MASK_MULTI_PROBES.band), blue, `${label} shows the ring band`);
    assert.deepEqual(at(MASK_MULTI_PROBES.rectA), blue, `${label} shows the first disjoint fill`);
    assert.deepEqual(at(MASK_MULTI_PROBES.rectB), blue, `${label} shows the second disjoint fill`);
    assert.deepEqual(at(MASK_MULTI_PROBES.hole), white, `${label} clips the hole`);
    assert.deepEqual(at(MASK_MULTI_PROBES.outside), white, `${label} clips outside every window`);
}

/**
 * Asserts the exported multi-contour mask: one additive entry per filled contour then one
 * subtractive hole entry, in that order, with the readback rectangle bounds.
 * @param {LottieAnimation} animation Exported Lottie JSON.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {void}
 */
export function assertMultiContourMaskJson(animation, readback) {
    assert.equal(animation.layers.length, 1, "the mask layer emits no drawable layer");
    const layer = animation.layers[0];
    assert.equal(layer.hasMask, true, "the masked layer carries hasMask");
    const masks = layer.masksProperties ?? [];
    assert.deepEqual(
        masks.map((property) => property.mode),
        ["a", "a", "a", "s"],
        "additive fills come before the subtractive hole",
    );
    const rows = readbackRows(readback);
    const holeRow = rows("contour").find((row) => row[4] === "noFill");
    assert.ok(holeRow, "the readback names the hole");
    assert.equal(masks[3].pt.a, 0, "the hole entry is static");
    const holePath = /** @type {Path} */ (masks[3].pt.k);
    assert.ok(
        sameRect(pathBounds(holePath), rowRectAt(holeRow, 5), 1),
        `the exported hole matches its readback bounds: ${JSON.stringify(pathBounds(holePath))}`,
    );
    for (const property of masks.slice(0, 3)) {
        assert.equal(property.pt.a, 0, "a static filled entry keeps one path value");
    }
}

/**
 * Builds one disposable Canvas document with a static multi-contour mask shape (ring plus two
 * disjoint filled rectangles), asserts its readback and probe geometry, exports it, checks the
 * additive/subtractive mask JSON, publishes it, and compares the published clip with lottie-web.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the multi-contour case is recorded.
 */
async function runMaskMultiContourCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const multiDir = join(maskDir, "multi-contour");
    await Promise.all([
        mkdir(join(multiDir, "lottie"), { recursive: true }),
        mkdir(join(multiDir, "lottie-png"), { recursive: true }),
        mkdir(join(multiDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(multiDir, `${MASK_MULTI_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildMultiContourMaskFixtureCode(document.pathURI), "create multi-contour stage mask fixture"),
    );
    await writeFile(join(multiDir, "fixture-readback.tsv"), `${readback}\n`);
    assertMultiContourMaskReadback(readback);
    assertMultiContourMaskProbes(readback);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(multiDir, "lottie") }),
        "export_lottie multi-contour stage mask",
    );
    assert.equal(exported.frameCount, MASK_MULTI_FRAMES, "the multi-contour fixture exports every frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported multi-contour mask reports no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertMultiContourMaskJson(animation, readback);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas multi-contour mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(multiDir, `${MASK_MULTI_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        multiDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_MULTI_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: multiDir,
            renderedDir: join(multiDir, "lottie-png"),
            differenceDir: join(multiDir, "difference-png"),
            logPath,
            frameCount: MASK_MULTI_FRAMES,
        },
    );
    for (const frame of [0, MASK_MULTI_FRAMES - 1]) {
        assertMultiContourMaskFramePng(
            PNG.sync.read(await readFile(capture.framePaths[frame])),
            `the published Canvas movie (frame ${frame})`,
        );
        assertMultiContourMaskFramePng(
            PNG.sync.read(await readFile(join(multiDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`))),
            `the lottie-web render (frame ${frame})`,
        );
    }
    await writeFile(
        join(multiDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(
        `Multi-contour stage mask read back, exported and compared on ${MASK_MULTI_FRAMES} frames (${multiDir}).`,
    );
}

export const MASK_SYMBOL_DOCUMENT_NAME = "lottie-mask-symbol-internal-smoke";
/** Symbol-local masked rectangle inside the Graphic definition. */
export const MASK_SYMBOL_MASKED_RECT = { left: 40, top: 40, right: 500, bottom: 360 };
/** Symbol-local filled mask ring (additive entry). */
export const MASK_SYMBOL_RING_RECT = { left: 80, top: 70, right: 220, bottom: 210 };
/** Symbol-local interior no-fill hole of the mask ring (subtractive entry). */
export const MASK_SYMBOL_HOLE_RECT = { left: 110, top: 100, right: 190, bottom: 180 };
/** First stage pose of the shared symbol instance. */
export const MASK_SYMBOL_POSE_A = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
/** Second stage pose: a different matrix proves the definition contour stays symbol-local. */
export const MASK_SYMBOL_POSE_B = { a: 1, b: 0, c: 0, d: 1, tx: 300, ty: 0 };
/** Pixel probes: the ring band shows the blue masked shape, the hole and the outside stay white. */
export const MASK_SYMBOL_PROBES = {
    band: { x: 90, y: 80 },
    hole: { x: 150, y: 140 },
    outside: { x: 300, y: 300 },
};

/**
 * Builds the symbol-internal mask fixture: a Graphic definition holding one static multi-contour
 * mask (filled ring plus an interior no-fill hole authored as one drawingLayer path) over one blue
 * raw rectangle, placed twice on the stage at different matrices.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildSymbolInternalMaskFixtureCode(pathURI) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected symbol mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10), SYMBOL = "sym_mask";
        var MASKED = ${JSON.stringify(MASK_SYMBOL_MASKED_RECT)};
        /** Adds one clockwise (filled) rectangle contour to a drawingLayer path.
         * @param path DrawingLayer path.
         * @param rect Authored rectangle.
         * @returns Nothing.
         */
        function addFilledContour(path, rect) {
            path.addPoint(rect.left, rect.top);
            path.addPoint(rect.right, rect.top);
            path.addPoint(rect.right, rect.bottom);
            path.addPoint(rect.left, rect.bottom);
            path.close();
        }
        /** Adds one counter-clockwise (hole) rectangle contour to a drawingLayer path.
         * @param path DrawingLayer path.
         * @param rect Authored rectangle.
         * @returns Nothing.
         */
        function addHoleContour(path, rect) {
            path.addPoint(rect.left, rect.top);
            path.addPoint(rect.left, rect.bottom);
            path.addPoint(rect.right, rect.bottom);
            path.addPoint(rect.right, rect.top);
            path.close();
        }
        /** Draws the symbol's mask as one raw multi-contour shape (ring plus interior hole).
         * @returns Nothing.
         */
        function drawMultiMask() {
            doc.selectNone();
            fill.style = "solid";
            fill.color = "#00FF00";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            var path = fl.drawingLayer.newPath();
            addFilledContour(path, ${JSON.stringify(MASK_SYMBOL_RING_RECT)});
            path.newContour();
            addHoleContour(path, ${JSON.stringify(MASK_SYMBOL_HOLE_RECT)});
            path.makeShape(false, true);
        }
        /** Reads the bounds of one contour's half-edges.
         * @param contour Interior contour.
         * @param label Failure label.
         * @returns Bounds and edge count.
         */
        function contourBounds(contour, label) {
            var edge = contour.getHalfEdge(), firstId = edge && edge.id, guard = 0;
            var left = null, top = null, right = null, bottom = null, edges = 0;
            while (edge && guard++ < 128) {
                var vertex = edge.getVertex();
                edges++;
                if (left === null || vertex.x < left) left = vertex.x;
                if (top === null || vertex.y < top) top = vertex.y;
                if (right === null || vertex.x > right) right = vertex.x;
                if (bottom === null || vertex.y > bottom) bottom = vertex.y;
                edge = edge.getNext();
                if (edge && String(edge.id) === String(firstId)) break;
            }
            if (!edge || String(edge.id) !== String(firstId)) throw new Error(label + " contour did not close");
            return { left: left, top: top, right: right, bottom: bottom, edges: edges };
        }
        /** Emits one layer row per symbol timeline layer.
         * @param timeline Symbol timeline.
         * @returns Nothing.
         */
        function readSymbolLayers(timeline) {
            for (var index = 0; index < timeline.layers.length; index++) {
                var layer = timeline.layers[index], parent = layer.parentLayer || null;
                var frame = layer.frames && layer.frames[0] ? layer.frames[0] : null;
                rows.push(["symbol-layer", index, layer.name, String(layer.layerType),
                    parent ? String(parent.name) : "", String(frame && frame.elements ? frame.elements.length : 0),
                    String(layer.frames.length)].join(TAB));
            }
        }
        /** Emits every interior contour of the symbol's mask layer, in read order.
         * @param timeline Symbol timeline.
         * @returns Nothing.
         */
        function readSymbolContours(timeline) {
            var index = timelineLayer(timeline, "mask_shape");
            var frame = index < 0 ? null : timeline.layers[index].frames[0];
            var element = frame && frame.elements ? frame.elements[0] : null;
            var shape = element && (element.contours ? element : element.shape);
            if (!shape || !shape.contours) throw new Error("symbol mask shape missing");
            for (var contourIndex = 0; contourIndex < shape.contours.length; contourIndex++) {
                var contour = shape.contours[contourIndex];
                if (!contour.interior) continue;
                var bounds = contourBounds(contour, "symbol mask contour " + contourIndex);
                rows.push(["symbol-contour", contourIndex, contour.fill ? String(contour.fill.style) : "",
                    bounds.left, bounds.top, bounds.right, bounds.bottom, String(bounds.edges)].join(TAB));
            }
            var maskedIndex = timelineLayer(timeline, "masked_shape");
            var maskedFrame = maskedIndex < 0 ? null : timeline.layers[maskedIndex].frames[0];
            var maskedElement = maskedFrame && maskedFrame.elements ? maskedFrame.elements[0] : null;
            var maskedBounds = shapeBounds("symbol masked shape", maskedElement);
            rows.push(["symbol-masked", maskedBounds.left, maskedBounds.top, maskedBounds.right,
                maskedBounds.bottom].join(TAB));
        }
        /** Reads the post-restore fixture rows; the caller runs it after the toolbar restore.
         * @returns Tab-delimited layer, contour, instance and document rows.
         */
        var rows = [];
        var readFixtureRows = function () {
            // Read the definition through a placed instance, the export path (a Library item's
            // timeline is the same object inside and outside edit mode).
            var stage = doc.getTimeline(), item = null, itemLayerIndex, itemFrame, itemElement;
            for (itemLayerIndex = 0; itemLayerIndex < stage.layers.length && !item; itemLayerIndex++) {
                itemFrame = stage.layers[itemLayerIndex].frames && stage.layers[itemLayerIndex].frames[0];
                itemElement = itemFrame && itemFrame.elements ? itemFrame.elements[0] : null;
                if (itemElement && itemElement.libraryItem &&
                    String(itemElement.libraryItem.name) === SYMBOL) item = itemElement.libraryItem;
            }
            if (!item) throw new Error("symbol item missing: " + SYMBOL);
            rows.push(["symbol-item", String(item.name), String(item.itemType), String(item.timeline.frameCount)].join(TAB));
            readSymbolLayers(item.timeline);
            readSymbolContours(item.timeline);
            for (var layerIndex = 0; layerIndex < stage.layers.length; layerIndex++) {
                var layer = stage.layers[layerIndex];
                var frame = layer.frames && layer.frames[0] ? layer.frames[0] : null;
                var element = frame && frame.elements ? frame.elements[0] : null;
                if (!element || !element.libraryItem) continue;
                var definition = element.libraryItem.timeline;
                var maskIndex = timelineLayer(definition, "mask_shape");
                var maskFrame = maskIndex < 0 ? null : definition.layers[maskIndex].frames[0];
                var maskElement = maskFrame && maskFrame.elements ? maskFrame.elements[0] : null;
                var maskShape = maskElement && (maskElement.contours ? maskElement : maskElement.shape);
                var filledBounds = null, filledCount = 0;
                for (var contourIndex = 0; maskShape && maskShape.contours && contourIndex < maskShape.contours.length; contourIndex++) {
                    var contour = maskShape.contours[contourIndex];
                    if (!contour.interior || !contour.fill || String(contour.fill.style) !== "solid") continue;
                    filledBounds = contourBounds(contour, "instance definition mask");
                    filledCount++;
                }
                rows.push(["stage-instance", layer.name, String(element.libraryItem.name), matrixRow(element),
                    String(filledCount), filledBounds ? [filledBounds.left, filledBounds.top, filledBounds.right,
                        filledBounds.bottom].join(",") : ""].join(TAB));
            }
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height),
                String(doc.type)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            if (!doc.library.addNewItem("graphic", SYMBOL)) throw new Error("symbol not created");
            doc.library.editItem(SYMBOL);
            var inner = doc.getTimeline();
            inner.currentFrame = 0;
            inner.currentLayer = 0;
            inner.layers[0].name = "masked_shape";
            drawRect(MASKED, "#0000FF");
            inner.currentLayer = timelineLayer(inner, "masked_shape");
            inner.currentFrame = 0;
            inner.addNewLayer("mask_shape", "mask", true);
            inner.layers[timelineLayer(inner, "masked_shape")].layerType = "masked";
            inner.currentLayer = timelineLayer(inner, "mask_shape");
            inner.currentFrame = 0;
            drawMultiMask();
            doc.exitEditMode();
            var stage = doc.getTimeline();
            stage.currentFrame = 0;
            stage.currentLayer = 0;
            stage.layers[0].name = "instA";
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, SYMBOL)) throw new Error("symbol not placed A");
            var instanceA = stage.layers[timelineLayer(stage, "instA")].frames[0].elements[0];
            // Write x/y (the published movie honors them; a directly written element.matrix is not
            // a verified Canvas placement, docs/animate-quirks.md).
            instanceA.x = ${MASK_SYMBOL_POSE_A.tx};
            instanceA.y = ${MASK_SYMBOL_POSE_A.ty};
            stage.currentLayer = timelineLayer(stage, "instA");
            stage.currentFrame = 0;
            stage.addNewLayer("instB", "normal", true);
            stage.currentLayer = timelineLayer(stage, "instB");
            stage.currentFrame = 0;
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, SYMBOL)) throw new Error("symbol not placed B");
            var instanceB = stage.layers[timelineLayer(stage, "instB")].frames[0].elements[0];
            instanceB.x = ${MASK_SYMBOL_POSE_B.tx};
            instanceB.y = ${MASK_SYMBOL_POSE_B.ty};
            stage.currentFrame = 0;
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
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
        doc.selectNone();
        return readFixtureRows();
    })()`;
}

/**
 * Asserts the symbol-internal mask readback: the definition's mask/masked layer types and parent, the
 * ring and hole contours in symbol-local coordinates, the masked rectangle, and two stage instances
 * that read the identical definition contour under different matrices.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {{ poseA: number[], poseB: number[] }} The two stage poses.
 */
export function assertSymbolInternalMaskReadback(readback) {
    const rows = readbackRows(readback);
    const item = rows("symbol-item")[0];
    assert.ok(item, "the symbol item reads back");
    assert.equal(item[2], "graphic", "the fixture symbol is a Graphic");
    assert.equal(item[3], "1", "the symbol definition holds one frame");
    const layers = rows("symbol-layer");
    const maskLayer = layers.find((row) => row[2] === "mask_shape");
    const maskedLayer = layers.find((row) => row[2] === "masked_shape");
    assert.ok(maskLayer && maskedLayer, "both symbol mask layers read back");
    assert.equal(Number(maskedLayer?.[1]), Number(maskLayer?.[1]) + 1, "the masked layer sits below the mask");
    assert.equal(maskLayer?.[3], "mask", "the symbol mask layer reads mask");
    assert.equal(maskedLayer?.[3], "masked", "the symbol masked layer reads masked");
    assert.equal(maskedLayer?.[4], "mask_shape", "the masked layer's parent reads as the symbol mask layer");
    assert.equal(maskLayer?.[5], "1", "the symbol mask layer holds one raw shape");
    const contours = rows("symbol-contour").map((row) => ({
        style: row[2],
        rect: rowRectAt(row, 3),
        edges: Number(row[7]),
    }));
    const ring = contours.find((contour) => contour.style === "solid");
    const hole = contours.find((contour) => contour.style === "noFill");
    assert.ok(ring && hole, "the symbol mask reads one filled ring and one interior hole");
    assert.ok(sameRect(ring.rect, MASK_SYMBOL_RING_RECT, 0.05), "the ring bounds read back symbol-local");
    assert.ok(sameRect(hole.rect, MASK_SYMBOL_HOLE_RECT, 0.05), "the hole bounds read back symbol-local");
    const masked = rows("symbol-masked")[0];
    assert.ok(masked, "the symbol masked rectangle reads back");
    assert.ok(
        sameRect(rowRectAt(masked, 1), MASK_SYMBOL_MASKED_RECT, 0.01),
        `the masked bounds read back symbol-local: ${JSON.stringify(rowRectAt(masked, 1))}`,
    );
    const instances = rows("stage-instance");
    assert.equal(instances.length, 2, "both stage instances read back");
    const poseA = instances[0][3].split(",").map(Number);
    const poseB = instances[1][3].split(",").map(Number);
    assert.equal(instances[0][4], "1", "the first instance reads the definition's one filled contour");
    assert.equal(instances[1][4], "1", "the second instance reads the definition's one filled contour");
    assert.notDeepEqual(poseA, poseB, "the two stage instances carry different matrices");
    // Both placements read the same symbol-local contour through their own definition timeline.
    assert.equal(instances[0][5], instances[1][5], "both instances share the definition's local mask contour");
    const document = rows("document")[0];
    assert.equal(document[4], "htmlcanvas", "the fixture is an HTML5 Canvas document");
    return { poseA, poseB };
}

/**
 * Asserts one captured symbol-mask frame: the ring band shows the blue masked shape while the hole
 * and the area outside every window stay white.
 * @param {import("pngjs").PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
 * @returns {void}
 */
export function assertSymbolInternalMaskFramePng(png, label) {
    const { rgb } = whiteForeground(png);
    assert.deepEqual(
        compositedPixelAt(rgb, png.width, MASK_SYMBOL_PROBES.band.x, MASK_SYMBOL_PROBES.band.y),
        [0, 0, 255],
        `${label} shows the symbol mask band`,
    );
    assert.deepEqual(
        compositedPixelAt(rgb, png.width, MASK_SYMBOL_PROBES.hole.x, MASK_SYMBOL_PROBES.hole.y),
        [255, 255, 255],
        `${label} clips the symbol mask hole`,
    );
    assert.deepEqual(
        compositedPixelAt(rgb, png.width, MASK_SYMBOL_PROBES.outside.x, MASK_SYMBOL_PROBES.outside.y),
        [255, 255, 255],
        `${label} clips outside the symbol mask`,
    );
}

/**
 * Asserts the exported symbol mask: the shared comp's masked layer carries the ring as an additive
 * entry and the hole as a subtractive one, and the root holds one precomp layer per placement.
 * @param {LottieAnimation & { assets?: { id: string, layers: LottieLayer[] }[] }} animation Exported Lottie JSON.
 * @returns {void}
 */
export function assertSymbolInternalMaskJson(animation) {
    assert.equal(animation.layers.length, 2, "both symbol placements export one precomp layer");
    assert.deepEqual(
        animation.layers.map((layer) => /** @type {{ refId?: string }} */ (layer).refId),
        ["comp_sym_mask", "comp_sym_mask"],
        "both placements reference the shared comp",
    );
    const asset = (animation.assets ?? []).find((candidate) => candidate.id === "comp_sym_mask");
    assert.ok(asset, "the symbol definition exports one shared comp");
    const maskedLayer = asset.layers.find((layer) => layer.hasMask === true);
    assert.ok(maskedLayer, "the comp's masked layer carries hasMask");
    const masks = maskedLayer.masksProperties ?? [];
    assert.deepEqual(
        masks.map((mask) => mask.mode),
        ["a", "s"],
        "the ring is additive and the hole subtractive",
    );
    assert.ok(sameRect(pathBounds(/** @type {Path} */ (masks[0].pt.k)), MASK_SYMBOL_RING_RECT, 1), "ring mask bounds");
    assert.ok(sameRect(pathBounds(/** @type {Path} */ (masks[1].pt.k)), MASK_SYMBOL_HOLE_RECT, 1), "hole mask bounds");
}

/**
 * Builds one disposable Canvas document whose Graphic definition holds a static multi-contour mask,
 * asserts its Animate readback, exports it, checks the comp's masksProperties and shared placement,
 * publishes it, and compares the published clip with lottie-web.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the symbol-internal mask case is recorded.
 */
async function runMaskSymbolInternalCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const symbolDir = join(maskDir, "symbol-internal");
    await Promise.all([
        mkdir(join(symbolDir, "lottie"), { recursive: true }),
        mkdir(join(symbolDir, "lottie-png"), { recursive: true }),
        mkdir(join(symbolDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(symbolDir, `${MASK_SYMBOL_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildSymbolInternalMaskFixtureCode(document.pathURI), "create symbol-internal mask fixture"),
    );
    await writeFile(join(symbolDir, "fixture-readback.tsv"), `${readback}\n`);
    assertSymbolInternalMaskReadback(readback);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(symbolDir, "lottie") }),
        "export_lottie symbol-internal mask",
    );
    assert.equal(exported.frameCount, 1, "the symbol mask fixture exports one frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported symbol mask reports no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertSymbolInternalMaskJson(animation);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas symbol mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(symbolDir, `${MASK_SYMBOL_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        symbolDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: 1, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: symbolDir,
            renderedDir: join(symbolDir, "lottie-png"),
            differenceDir: join(symbolDir, "difference-png"),
            logPath,
            frameCount: 1,
        },
    );
    assertSymbolInternalMaskFramePng(
        PNG.sync.read(await readFile(capture.framePaths[0])),
        "the published Canvas movie",
    );
    assertSymbolInternalMaskFramePng(
        PNG.sync.read(await readFile(join(symbolDir, "lottie-png", "frame-00.png"))),
        "the lottie-web render",
    );
    await writeFile(
        join(symbolDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(`Symbol-internal mask read back, exported and compared (${symbolDir}).`);
}

/**
 * Builds one disposable Canvas document with a static stage mask pair, asserts its Animate
 * readback, exports it, checks the mask JSON structure, publishes it, and compares the published
 * clip with lottie-web while also checking that the export left the original document untouched.
 * @param {MaskContext} ctx Shared scenario context.
 * @returns {Promise<void>} Resolves when the mask section is recorded.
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
    /** @type {ExportResult} */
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
    const content = /** @type {ShapeItem[]} */ (shapeItems(shapeLayer)).find(({ ty }) => ty === "sh");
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
    await runMaskShapeTweenCase(ctx, maskDir);
    await runMaskInstanceCase(ctx, maskDir);
    await runMaskStageMotionCase(ctx, maskDir);
    await runMaskHoistedMovieClipCase(ctx, maskDir);
    await runMaskMovingContentCase(ctx, maskDir);
    await runMaskMultipleCase(ctx, maskDir);
    await runMaskMultiContourCase(ctx, maskDir);
    await runMaskSymbolInternalCase(ctx, maskDir);
    await runMaskMovieClipCase(ctx, maskDir);
    await runMaskSymbolInstanceCase(ctx, maskDir);
    await runMaskInstanceMultiContourCase(ctx, maskDir);
    await runMaskInstanceMultiContourCase(ctx, maskDir, "movie clip");
    await runMaskSymbolTweenCase(ctx, maskDir);
    await runMaskSymbolTweenCase(ctx, maskDir, "motion");
    await runMaskSymbolTweenCase(ctx, maskDir, "classic", "movie clip");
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

export const MASK_MC_DOCUMENT_NAME = "lottie-mask-movieclip-smoke";
/** Exported frames of the one-frame MovieClip mask fixture. */
export const MASK_MC_FRAMES = 1;
/** Large blue masked rectangle behind the rotated MovieClip mask window. */
export const MASK_MC_MASKED_RECT = { left: 60, top: 60, right: 520, bottom: 360 };
/** The MovieClip definition's one local raw rectangle. */
export const MASK_MC_SYMBOL_RECT = { left: 0, top: 0, right: 80, bottom: 60 };
/** Instance pose written by property (the published movie honours these, not a raw element.matrix). */
export const MASK_MC_POSE = { x: 220, y: 180, scaleX: 1.2, scaleY: 0.8, rotation: 20 };

/**
 * Builds the one-frame MovieClip mask fixture: a mask layer holding one MovieClip instance whose
 * definition is a single raw rectangle, over one large blue raw rectangle. The pose rotates and
 * scales the instance so the published window must be the composed quad, not its bounding box.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildMovieClipMaskFixtureCode(pathURI) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected MovieClip mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10), SYMBOL = "mc_mask";
        var MASKED = ${JSON.stringify(MASK_MC_MASKED_RECT)};
        var SYMBOL_RECT = ${JSON.stringify(MASK_MC_SYMBOL_RECT)};
        /** Reads the post-restore fixture rows.
         * @returns Tab-delimited layer, symbol, pose, contour, masked and document rows.
         */
        var readFixtureRows = function () {
            var stage = doc.getTimeline(), rows = [];
            var maskIndex = findLayer("mask_mc"), maskedIndex = findLayer("masked_mc");
            if (maskIndex < 0 || maskedIndex < 0) throw new Error("MovieClip mask layers missing");
            var maskLayer = stage.layers[maskIndex], maskedLayer = stage.layers[maskedIndex];
            var parentName = maskedLayer.parentLayer ? String(maskedLayer.parentLayer.name) : "";
            rows.push(["layer", maskIndex, "mask_mc", String(maskLayer.layerType), "",
                maskLayer.frames[0].elements.length, String(maskLayer.frames.length)].join(TAB));
            rows.push(["layer", maskedIndex, "masked_mc", String(maskedLayer.layerType), parentName,
                maskedLayer.frames[0].elements.length, String(maskedLayer.frames.length)].join(TAB));
            var maskElement = maskLayer.frames[0].elements[0];
            if (!maskElement || maskElement.instanceType !== "symbol") throw new Error("mask layer holds no instance");
            var item = maskElement.libraryItem, inner = item.timeline;
            var innerElement = inner.layers[0].frames[0].elements[0];
            var innerBounds = shapeBounds("MovieClip mask shape", innerElement);
            rows.push(["symbol", String(item.name), String(item.itemType),
                String(maskElement.symbolType || item.itemType), String(inner.frameCount),
                String(inner.layers.length), matrixRow(innerElement),
                innerBounds.left, innerBounds.top, innerBounds.right, innerBounds.bottom].join(TAB));
            rows.push(["pose", matrixRow(maskElement), String(maskElement.scaleX), String(maskElement.scaleY),
                String(maskElement.rotation), String(maskElement.x), String(maskElement.y)].join(TAB));
            var maskedElement = maskedLayer.frames[0].elements[0];
            var maskedBounds = shapeBounds("MovieClip masked shape", maskedElement);
            var maskedContour = solidContour(maskedElement, "MovieClip masked shape");
            rows.push(["masked", maskedBounds.left, maskedBounds.top, maskedBounds.right, maskedBounds.bottom,
                edgeCount(maskedContour, "MovieClip masked shape"), String(maskedContour.fill.style),
                String(maskedContour.fill.color)].join(TAB));
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height),
                String(doc.type)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            if (!doc.library.addNewItem("movie clip", SYMBOL)) throw new Error("MovieClip symbol not created");
            doc.library.editItem(SYMBOL);
            var inner = doc.getTimeline();
            inner.currentFrame = 0;
            inner.currentLayer = 0;
            drawRect(SYMBOL_RECT, "#00FF00");
            doc.exitEditMode();
            var stage = doc.getTimeline();
            stage.currentFrame = 0;
            stage.currentLayer = 0;
            stage.layers[0].name = "masked_mc";
            drawRect(MASKED, "#0000FF");
            stage.currentLayer = findLayer("masked_mc");
            stage.currentFrame = 0;
            stage.addNewLayer("mask_mc", "mask", true);
            stage.layers[findLayer("masked_mc")].layerType = "masked";
            stage.currentLayer = findLayer("mask_mc");
            stage.currentFrame = 0;
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, SYMBOL)) throw new Error("MovieClip not placed");
            var maskElement = stage.layers[findLayer("mask_mc")].frames[0].elements[0];
            // A mask layer's published window honours property writes; a directly written element.matrix
            // is ignored by the published movie (docs/animate-quirks.md).
            maskElement.scaleX = ${MASK_MC_POSE.scaleX};
            maskElement.scaleY = ${MASK_MC_POSE.scaleY};
            maskElement.rotation = ${MASK_MC_POSE.rotation};
            maskElement.x = ${MASK_MC_POSE.x};
            maskElement.y = ${MASK_MC_POSE.y};
            stage.currentFrame = 0;
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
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
        doc.selectNone();
        return readFixtureRows();
    })()`;
}

/**
 * Reads the quad a one-frame MovieClip mask instance composes from its readback.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {{ quad: PointPair[], bounds: Rect, masked: Rect, pose: Matrix }} Composed window and inputs.
 */
export function movieClipMaskPoses(readback) {
    const rows = readbackRows(readback);
    const symbol = rows("symbol")[0];
    const poseRow = rows("pose")[0];
    const maskedRow = rows("masked")[0];
    assert.ok(symbol && poseRow && maskedRow, "the MovieClip mask readback rows exist");
    const inner = poseMatrix(symbol, 6);
    const pose = poseMatrix(poseRow, 1);
    const quad = stageQuad(rowRectAt(symbol, 7), composeMatrix(pose, inner));
    return { quad, bounds: quadRect(quad), masked: rowRectAt(maskedRow, 1), pose };
}

/**
 * Asserts the one-frame MovieClip mask readback: one-frame item, mask/masked layers and parent, the
 * inner raw rectangle, a non-identity pose and the masked rectangle.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {{ quad: PointPair[], bounds: Rect, masked: Rect, pose: Matrix }} Composed window.
 */
export function assertMovieClipMaskReadback(readback) {
    const rows = readbackRows(readback);
    const symbol = rows("symbol")[0];
    assert.ok(symbol, "the MovieClip mask symbol reads back");
    assert.equal(symbol[1], "mc_mask");
    assert.equal(symbol[2], "movie clip", "the mask symbol item is a MovieClip");
    assert.equal(symbol[4], "1", "the MovieClip definition holds one frame");
    assert.equal(symbol[5], "1", "the MovieClip definition holds one layer");
    const layers = rows("layer");
    const maskLayer = layers.find((row) => row[2] === "mask_mc");
    const maskedLayer = layers.find((row) => row[2] === "masked_mc");
    assert.ok(maskLayer && maskedLayer, "both MovieClip mask layers read back");
    assert.equal(maskLayer[3], "mask");
    assert.equal(maskedLayer[3], "masked");
    assert.equal(maskedLayer[4], "mask_mc", "the masked layer's parent reads as the MovieClip mask layer");
    assert.equal(maskLayer[5], "1", "the mask layer holds one instance");
    const innerBounds = rowRectAt(symbol, 7);
    assert.ok(
        sameRect(innerBounds, MASK_MC_SYMBOL_RECT, 0.05),
        `the inner raw rectangle reads back: ${JSON.stringify(innerBounds)}`,
    );
    const poseRow = rows("pose")[0];
    const pose = poseMatrix(poseRow, 1);
    assert.ok(
        Math.abs(pose.a - 1) +
            Math.abs(pose.b) +
            Math.abs(pose.c) +
            Math.abs(pose.d - 1) +
            Math.abs(pose.tx) +
            Math.abs(pose.ty) >
            1,
        "the instance pose is non-identity",
    );
    const maskedRow = rows("masked")[0];
    assert.ok(sameRect(rowRectAt(maskedRow, 1), MASK_MC_MASKED_RECT, 0.01), "the masked rectangle reads back");
    assert.equal(maskedRow[6], "solid");
    const document = rows("document")[0];
    assert.equal(document[4], "htmlcanvas", "the fixture is an HTML5 Canvas document");
    return movieClipMaskPoses(readback);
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
 * Asserts the exported masksProperties equals the composed readback quad.
 * @param {LottieAnimation} animation Exported Lottie JSON.
 * @param {PointPair[]} quad Composed window from the readback.
 * @returns {void}
 */
export function assertMovieClipMaskJson(animation, quad) {
    assert.equal(animation.layers.length, 1, "the mask layer emits no drawable layer");
    const layer = animation.layers[0];
    assert.equal(layer.hasMask, true, "the masked layer carries hasMask");
    const masks = layer.masksProperties ?? [];
    assert.equal(masks.length, 1, "the one-frame MovieClip mask writes one entry");
    assert.equal(masks[0].mode, "a");
    assert.equal(masks[0].pt.a, 0, "the one-frame mask stays static");
    const exported = /** @type {Path} */ (masks[0].pt.k).v;
    assert.equal(exported.length, quad.length, "the mask keeps the readback vertex count");
    const matched = new Set();
    for (const [index, point] of exported.entries()) {
        const match = quad.findIndex(
            (candidate, candidateIndex) =>
                !matched.has(candidateIndex) &&
                Math.abs(candidate[0] - point[0]) <= 1 &&
                Math.abs(candidate[1] - point[1]) <= 1,
        );
        assert.ok(match >= 0, `mask vertex ${index} matches a composed-quad corner`);
        matched.add(match);
    }
}

/**
 * Builds one disposable Canvas document with a one-frame MovieClip mask over one blue raw shape,
 * asserts its readback and probe geometry, exports it, checks the masksProperties, publishes it and
 * compares the published clip with lottie-web.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the MovieClip mask case is recorded.
 */
async function runMaskMovieClipCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const clipDir = join(maskDir, "movieclip-instance");
    await Promise.all([
        mkdir(join(clipDir, "lottie"), { recursive: true }),
        mkdir(join(clipDir, "lottie-png"), { recursive: true }),
        mkdir(join(clipDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(clipDir, `${MASK_MC_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildMovieClipMaskFixtureCode(document.pathURI), "create MovieClip mask fixture"),
    );
    await writeFile(join(clipDir, "fixture-readback.tsv"), `${readback}\n`);
    const poses = assertMovieClipMaskReadback(readback);
    const probes = movieClipMaskProbes(poses);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(clipDir, "lottie") }),
        "export_lottie MovieClip mask",
    );
    assert.equal(exported.frameCount, MASK_MC_FRAMES, "the MovieClip mask fixture exports one frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported one-frame MovieClip mask reports no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertMovieClipMaskJson(animation, poses.quad);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas MovieClip mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(clipDir, `${MASK_MC_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        clipDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_MC_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: clipDir,
            renderedDir: join(clipDir, "lottie-png"),
            differenceDir: join(clipDir, "difference-png"),
            logPath,
            frameCount: MASK_MC_FRAMES,
        },
    );
    assertMovieClipMaskFramePng(
        PNG.sync.read(await readFile(capture.framePaths[0])),
        "the published Canvas movie",
        probes,
    );
    assertMovieClipMaskFramePng(
        PNG.sync.read(await readFile(join(clipDir, "lottie-png", "frame-00.png"))),
        "the lottie-web render",
        probes,
    );
    await writeFile(
        join(clipDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                quad: poses.quad,
                probes,
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(`One-frame MovieClip mask read back, exported and compared (${clipDir}).`);
}

export const MASK_SYMBOL_INSTANCE_DOCUMENT_NAME = "lottie-mask-symbol-instance-smoke";
/** Exported frames of the symbol-internal instance mask fixture. */
export const MASK_SYMBOL_INSTANCE_FRAMES = 1;
/** Symbol-local blue masked rectangle inside each outer definition. */
export const MASK_SYMBOL_INSTANCE_MASKED_RECT = { left: 20, top: 20, right: 460, bottom: 160 };
/** The inner mask symbol's one raw rectangle. */
export const MASK_SYMBOL_INSTANCE_SHAPE = { left: 0, top: 0, right: 80, bottom: 60 };
/** Pose of the inner mask instance inside the outer definition. */
export const MASK_SYMBOL_INSTANCE_POSE = { x: 120, y: 45, scaleX: 1.2, scaleY: 0.8, rotation: 20 };
/** Stage placement of each outer definition (separate bands inside the 550x400 stage). */
export const MASK_SYMBOL_INSTANCE_STAGE = { G: { x: 40, y: 20 }, MC: { x: 40, y: 220 } };

/**
 * Builds the symbol-internal instance mask fixture: an outer Graphic with a static Graphic mask
 * instance and an outer MovieClip with a one-frame MovieClip mask instance, each over one blue raw
 * rectangle inside the definition, placed on the stage in separate bands.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildSymbolInstanceMaskFixtureCode(pathURI) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected symbol instance mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10);
        var MASKED = ${JSON.stringify(MASK_SYMBOL_INSTANCE_MASKED_RECT)};
        var SHAPE = ${JSON.stringify(MASK_SYMBOL_INSTANCE_SHAPE)};
        var POSE = ${JSON.stringify(MASK_SYMBOL_INSTANCE_POSE)};
        var CASES = [
            { tag: "G", outer: "sym_g", inner: "g_mask_inner", stageName: "inst_g", pose: ${JSON.stringify(MASK_SYMBOL_INSTANCE_STAGE.G)} },
            { tag: "MC", outer: "sym_mc", inner: "mc_mask_inner", stageName: "inst_mc", pose: ${JSON.stringify(MASK_SYMBOL_INSTANCE_STAGE.MC)} }
        ];
        /** Leaves the open symbol timeline.
         * @returns Nothing.
         */
        function closeItem() {
            doc.exitEditMode();
        }
        /** Places one item on a stage layer with a translation pose.
         * @param stage Stage timeline.
         * @param layerName Stage layer.
         * @param itemName Library item.
         * @param pose Translation pose.
         * @returns Nothing.
         */
        function placeOn(stage, layerName, itemName, pose) {
            stage.currentLayer = timelineLayer(stage, layerName);
            stage.currentFrame = 0;
            doc.selectNone();
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, itemName)) throw new Error(itemName + " not placed");
            var element = stage.layers[timelineLayer(stage, layerName)].frames[0].elements[0];
            element.x = pose.x;
            element.y = pose.y;
        }
        /** Authors one outer definition: masked raw shape under a mask layer holding the inner item.
         * @param itemType Outer item type.
         * @param outerName Outer item name.
         * @param innerName Inner mask item name.
         * @returns Nothing.
         */
        function authorOuter(itemType, outerName, innerName) {
            var outer = openItem(itemType, outerName);
            outer.currentFrame = 0;
            outer.currentLayer = 0;
            outer.layers[0].name = "masked_shape";
            drawRect(MASKED, "#0000FF");
            outer.currentLayer = timelineLayer(outer, "masked_shape");
            outer.currentFrame = 0;
            outer.addNewLayer("mask_shape", "mask", true);
            outer.layers[timelineLayer(outer, "masked_shape")].layerType = "masked";
            outer.currentLayer = timelineLayer(outer, "mask_shape");
            outer.currentFrame = 0;
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, innerName)) throw new Error(innerName + " not placed");
            var element = outer.layers[timelineLayer(outer, "mask_shape")].frames[0].elements[0];
            element.scaleX = POSE.scaleX;
            element.scaleY = POSE.scaleY;
            element.rotation = POSE.rotation;
            element.x = POSE.x;
            element.y = POSE.y;
            closeItem();
        }
        var rows = [];
        var readFixtureRows = function () {
            var stage = doc.getTimeline();
            for (var caseIndex = 0; caseIndex < CASES.length; caseIndex++) {
                var entry = CASES[caseIndex];
                var stageElement = stage.layers[timelineLayer(stage, entry.stageName)].frames[0].elements[0];
                var outerItem = stageElement.libraryItem, outer = outerItem.timeline;
                rows.push(["stagePose", entry.tag, matrixRow(stageElement)].join(TAB));
                rows.push(["outer", entry.tag, String(outerItem.name), String(outerItem.itemType),
                    String(outer.frameCount), String(outer.layers.length)].join(TAB));
                for (var layerIndex = 0; layerIndex < outer.layers.length; layerIndex++) {
                    var layer = outer.layers[layerIndex], parent = layer.parentLayer || null;
                    var frame = layer.frames && layer.frames[0] ? layer.frames[0] : null;
                    rows.push(["outerLayer", entry.tag, layerIndex, layer.name, String(layer.layerType),
                        parent ? String(parent.name) : "", String(frame && frame.elements ? frame.elements.length : 0)].join(TAB));
                }
                var maskElement = outer.layers[timelineLayer(outer, "mask_shape")].frames[0].elements[0];
                var innerItem = maskElement.libraryItem, inner = innerItem.timeline;
                var innerElement = inner.layers[0].frames[0].elements[0];
                rows.push(["maskInstance", entry.tag, String(innerItem.name), String(innerItem.itemType),
                    String(maskElement.symbolType || innerItem.itemType), matrixRow(maskElement)].join(TAB));
                rows.push(["inner", entry.tag, String(inner.frameCount), String(inner.layers.length),
                    String(inner.layers[0].layerType), matrixRow(innerElement), solidHull(innerElement)].join(TAB));
                rows.push(["masked", entry.tag,
                    solidHull(outer.layers[timelineLayer(outer, "masked_shape")].frames[0].elements[0])].join(TAB));
            }
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height),
                String(doc.type)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            var inner = openItem("graphic", "g_mask_inner");
            drawRect(SHAPE, "#FF00FF");
            closeItem();
            inner = openItem("movie clip", "mc_mask_inner");
            drawRect(SHAPE, "#FF00FF");
            closeItem();
            authorOuter("graphic", "sym_g", "g_mask_inner");
            authorOuter("movie clip", "sym_mc", "mc_mask_inner");
            var stage = doc.getTimeline();
            stage.currentFrame = 0;
            stage.currentLayer = 0;
            stage.layers[0].name = "inst_g";
            placeOn(stage, "inst_g", "sym_g", CASES[0].pose);
            stage.currentLayer = timelineLayer(stage, "inst_g");
            stage.currentFrame = 0;
            stage.addNewLayer("inst_mc", "normal", true);
            stage.currentLayer = timelineLayer(stage, "inst_mc");
            stage.currentFrame = 0;
            placeOn(stage, "inst_mc", "sym_mc", CASES[1].pose);
            stage.currentFrame = 0;
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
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
        doc.selectNone();
        return readFixtureRows();
    })()`;
}

/**
 * Reads the two composed windows a symbol-internal instance mask produces from the readback.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {Record<string, { quad: PointPair[], bounds: Rect, masked: Rect, symbolQuad: PointPair[] }>} Per case.
 */
export function symbolInstanceMaskPoses(readback) {
    const rows = readbackRows(readback);
    const cases = ["G", "MC"];
    /** @type {Record<string, { quad: PointPair[], bounds: Rect, masked: Rect, symbolQuad: PointPair[] }>} */
    const result = {};
    for (const tag of cases) {
        const outer = rows("outer").find((row) => row[1] === tag);
        const instance = rows("maskInstance").find((row) => row[1] === tag);
        const inner = rows("inner").find((row) => row[1] === tag);
        const masked = rows("masked").find((row) => row[1] === tag);
        const stagePose = rows("stagePose").find((row) => row[1] === tag);
        assert.ok(
            outer && instance && inner && masked && stagePose,
            `${tag}: symbol-instance mask readback rows exist`,
        );
        const hull = rowRectAt(String(inner[6]).split(","), 0);
        const innerMatrix = poseMatrix(inner, 5);
        const instanceMatrix = poseMatrix(instance, 5);
        const stageMatrix = poseMatrix(stagePose, 2);
        const symbolQuad = stageQuad(hull, composeMatrix(instanceMatrix, innerMatrix));
        const stageQuadPoints = stageQuad(hull, composeMatrix(stageMatrix, composeMatrix(instanceMatrix, innerMatrix)));
        result[tag] = {
            quad: stageQuadPoints,
            bounds: quadRect(stageQuadPoints),
            masked: quadRect(stageQuad(rowRectAt(String(masked[2]).split(","), 0), stageMatrix)),
            symbolQuad,
        };
    }
    return result;
}

/**
 * Composes two affine matrices (outer after inner).
 * @param {Matrix} outer Outer matrix.
 * @param {Matrix} inner Inner matrix.
 * @returns {Matrix} Composed matrix.
 */
function composeMatrix(outer, inner) {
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
 * Asserts the symbol-internal instance mask readback: outer item type/frame, the pair, one instance,
 * a one-frame one-contour inner item and the masked rectangle.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {Record<string, { quad: PointPair[], bounds: Rect, masked: Rect, symbolQuad: PointPair[] }>} Per case.
 */
export function assertSymbolInstanceMaskReadback(readback) {
    const rows = readbackRows(readback);
    for (const [tag, outerType] of [
        ["G", "graphic"],
        ["MC", "movie clip"],
    ]) {
        const outer = rows("outer").find((row) => row[1] === tag);
        assert.ok(outer, `${tag}: outer definition reads back`);
        assert.equal(outer[2], tag === "G" ? "sym_g" : "sym_mc");
        assert.equal(outer[3], outerType, `${tag}: outer item type reads back`);
        assert.equal(outer[4], "1", `${tag}: outer definition holds one frame`);
        const layers = rows("outerLayer").filter((row) => row[1] === tag);
        const maskLayer = layers.find((row) => row[3] === "mask_shape");
        const maskedLayer = layers.find((row) => row[3] === "masked_shape");
        assert.ok(maskLayer && maskedLayer, `${tag}: both layers read back`);
        assert.equal(maskLayer[4], "mask");
        assert.equal(maskedLayer[4], "masked");
        assert.equal(maskedLayer[5], "mask_shape", `${tag}: masked layer parent is the mask layer`);
        assert.equal(maskLayer[6], "1", `${tag}: mask layer holds one instance`);
        const instance = rows("maskInstance").find((row) => row[1] === tag);
        assert.ok(instance, `${tag}: mask instance reads back`);
        assert.equal(instance[4], tag === "G" ? "graphic" : "movie clip");
        const inner = rows("inner").find((row) => row[1] === tag);
        assert.ok(inner, `${tag}: inner definition reads back`);
        assert.equal(inner[2], "1", `${tag}: inner item holds one frame`);
        assert.equal(inner[3], "1", `${tag}: inner item holds one layer`);
        assert.equal(inner[4], "normal");
        const hull = rowRectAt(String(inner[6]).split(","), 0);
        assert.ok(sameRect(hull, MASK_SYMBOL_INSTANCE_SHAPE, 0.05), `${tag}: inner raw rectangle reads back`);
        const maskedRow = rows("masked").find((row) => row[1] === tag);
        assert.ok(maskedRow, `${tag}: masked rectangle reads back`);
        const masked = rowRectAt(String(maskedRow[2]).split(","), 0);
        assert.ok(sameRect(masked, MASK_SYMBOL_INSTANCE_MASKED_RECT, 0.01), `${tag}: masked rectangle reads back`);
    }
    const document = rows("document")[0];
    assert.equal(document[4], "htmlcanvas");
    return symbolInstanceMaskPoses(readback);
}

/**
 * Asserts the exported comps: each masked layer carries the symbol-local composed quad as one static
 * additive mask, and the root holds one precomp layer per outer definition.
 * @param {LottieAnimation & { assets?: { id: string, layers: LottieLayer[] }[] }} animation Exported Lottie JSON.
 * @param {Record<string, { symbolQuad: PointPair[] }>} poses Per-case composed windows.
 * @returns {void}
 */
export function assertSymbolInstanceMaskJson(animation, poses) {
    assert.equal(animation.layers.length, 2, "both outer definitions export one precomp layer");
    assert.deepEqual([...animation.layers.map((layer) => /** @type {{ refId?: string }} */ (layer).refId)].sort(), [
        "comp_sym_g",
        "comp_sym_mc",
    ]);
    for (const [tag, id] of [
        ["G", "comp_sym_g"],
        ["MC", "comp_sym_mc"],
    ]) {
        const asset = (animation.assets ?? []).find((candidate) => candidate.id === id);
        assert.ok(asset, `${tag}: shared comp exists`);
        const maskedLayer = asset.layers.find((layer) => layer.hasMask === true);
        assert.ok(maskedLayer, `${tag}: masked layer carries hasMask`);
        const masks = maskedLayer.masksProperties ?? [];
        assert.equal(masks.length, 1, `${tag}: one mask entry`);
        assert.equal(masks[0].mode, "a");
        assert.equal(masks[0].pt.a, 0, `${tag}: static mask`);
        const exported = /** @type {Path} */ (masks[0].pt.k).v;
        const expected = poses[tag].symbolQuad;
        assert.equal(exported.length, expected.length, `${tag}: vertex count matches`);
        const matched = new Set();
        for (const [index, point] of exported.entries()) {
            const match = expected.findIndex(
                (candidate, candidateIndex) =>
                    !matched.has(candidateIndex) &&
                    Math.abs(candidate[0] - point[0]) <= 1 &&
                    Math.abs(candidate[1] - point[1]) <= 1,
            );
            assert.ok(match >= 0, `${tag}: mask vertex ${index} matches the symbol-local composed quad`);
            matched.add(match);
        }
    }
}

/**
 * Builds one disposable Canvas document with an instance mask inside a Graphic and inside a
 * MovieClip definition, asserts its readback and probes, exports it, checks the comp masks, publishes
 * it and compares the published clip with lottie-web.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the symbol-instance mask case is recorded.
 */
async function runMaskSymbolInstanceCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const symbolDir = join(maskDir, "symbol-instance");
    await Promise.all([
        mkdir(join(symbolDir, "lottie"), { recursive: true }),
        mkdir(join(symbolDir, "lottie-png"), { recursive: true }),
        mkdir(join(symbolDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(symbolDir, `${MASK_SYMBOL_INSTANCE_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildSymbolInstanceMaskFixtureCode(document.pathURI), "create symbol-instance mask fixture"),
    );
    await writeFile(join(symbolDir, "fixture-readback.tsv"), `${readback}\n`);
    const poses = assertSymbolInstanceMaskReadback(readback);
    /** @type {Record<string, ReturnType<typeof movieClipMaskProbes>>} */
    const probes = {};
    for (const tag of ["G", "MC"]) {
        probes[tag] = movieClipMaskProbes(poses[tag]);
    }
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(symbolDir, "lottie") }),
        "export_lottie symbol-instance mask",
    );
    assert.equal(
        exported.frameCount,
        MASK_SYMBOL_INSTANCE_FRAMES,
        "the symbol-instance mask fixture exports one frame",
    );
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported symbol-instance masks report no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertSymbolInstanceMaskJson(animation, poses);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas symbol-instance mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(symbolDir, `${MASK_SYMBOL_INSTANCE_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        symbolDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_SYMBOL_INSTANCE_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: symbolDir,
            renderedDir: join(symbolDir, "lottie-png"),
            differenceDir: join(symbolDir, "difference-png"),
            logPath,
            frameCount: MASK_SYMBOL_INSTANCE_FRAMES,
        },
    );
    const publishedPng = PNG.sync.read(await readFile(capture.framePaths[0]));
    const renderedPng = PNG.sync.read(await readFile(join(symbolDir, "lottie-png", "frame-00.png")));
    for (const tag of ["G", "MC"]) {
        assertMovieClipMaskFramePng(publishedPng, `the published Canvas movie (${tag})`, probes[tag]);
        assertMovieClipMaskFramePng(renderedPng, `the lottie-web render (${tag})`, probes[tag]);
    }
    await writeFile(
        join(symbolDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                quads: Object.fromEntries(["G", "MC"].map((tag) => [tag, poses[tag].quad])),
                probes,
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(`Symbol-internal instance mask read back, exported and compared (${symbolDir}).`);
}

export const MASK_INSTANCE_MULTI_DOCUMENT_NAME = "lottie-mask-instance-multi-smoke";
/** Exported frames of the multi-contour instance mask fixture. */
export const MASK_INSTANCE_MULTI_FRAMES = 1;
/** Large blue masked rectangle inside the outer definition (symbol-local). */
export const MASK_INSTANCE_MULTI_MASKED_RECT = { left: 20, top: 10, right: 520, bottom: 300 };
/** Filled ring rectangle of the mask instance's definition. */
export const MASK_INSTANCE_MULTI_RING_RECT = { left: 80, top: 70, right: 220, bottom: 210 };
/** Interior no-fill hole of the ring. */
export const MASK_INSTANCE_MULTI_HOLE_RECT = { left: 110, top: 100, right: 190, bottom: 180 };
/** First disjoint filled rectangle of the same mask shape. */
export const MASK_INSTANCE_MULTI_RECT_A = { left: 270, top: 70, right: 420, bottom: 150 };
/** Second disjoint filled rectangle of the same mask shape. */
export const MASK_INSTANCE_MULTI_RECT_B = { left: 270, top: 190, right: 420, bottom: 270 };
/** Mask instance pose (a translation the published Canvas movie keeps). */
export const MASK_INSTANCE_MULTI_POSE = { x: 30, y: 40 };
/** Stage pose of the outer definition. */
export const MASK_INSTANCE_MULTI_STAGE = { x: 20, y: 20 };
/** Pixel probes in stage coordinates: ring band and both fills show blue, the hole and outside stay white. */
export const MASK_INSTANCE_MULTI_PROBES = {
    band: { x: 140, y: 140 },
    hole: { x: 200, y: 200 },
    rectA: { x: 385, y: 170 },
    rectB: { x: 385, y: 290 },
    outside: { x: 310, y: 180 },
};

/**
 * Builds the multi-contour instance mask fixture: a Graphic definition whose mask layer holds one
 * Graphic instance, and that instance's definition holds one raw shape with a ring (filled outer
 * contour plus an interior no-fill hole) and two disjoint filled rectangles, over a blue masked
 * rectangle. The instance pose is a translation, so the exported mask contours are the instance
 * matrix composed with every symbol-local contour.
 * @param {string} pathURI Exact disposable document URI.
 * @param {string} [innerItemType] Symbol item type of the mask instance (default `graphic`).
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildInstanceMultiContourMaskFixtureCode(pathURI, innerItemType = "graphic") {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected instance multi-contour mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10);
        var INNER_TYPE = ${JSON.stringify(innerItemType)};
        var MASKED = ${JSON.stringify(MASK_INSTANCE_MULTI_MASKED_RECT)};
        var RING = ${JSON.stringify(MASK_INSTANCE_MULTI_RING_RECT)};
        var HOLE = ${JSON.stringify(MASK_INSTANCE_MULTI_HOLE_RECT)};
        var RECT_A = ${JSON.stringify(MASK_INSTANCE_MULTI_RECT_A)};
        var RECT_B = ${JSON.stringify(MASK_INSTANCE_MULTI_RECT_B)};
        var POSE = ${JSON.stringify(MASK_INSTANCE_MULTI_POSE)};
        var STAGE = ${JSON.stringify(MASK_INSTANCE_MULTI_STAGE)};
        /** Adds one clockwise filled rectangle to a drawingLayer path.
         * @param path DrawingLayer path.
         * @param rect Authored rectangle.
         * @returns Nothing.
         */
        function addFilledRectContour(path, rect) {
            path.addPoint(rect.left, rect.top);
            path.addPoint(rect.right, rect.top);
            path.addPoint(rect.right, rect.bottom);
            path.addPoint(rect.left, rect.bottom);
            path.close();
        }
        /** Adds one counter-clockwise hole rectangle to a drawingLayer path.
         * @param path DrawingLayer path.
         * @param rect Authored rectangle.
         * @returns Nothing.
         */
        function addHoleRectContour(path, rect) {
            path.addPoint(rect.left, rect.top);
            path.addPoint(rect.left, rect.bottom);
            path.addPoint(rect.right, rect.bottom);
            path.addPoint(rect.right, rect.top);
            path.close();
        }
        /** Reads one interior contour's bounds and edge count.
         * @param contour Interior contour.
         * @returns Bounds and edge count.
         */
        function contourBounds(contour) {
            var edge = contour.getHalfEdge(), firstId = edge && edge.id, guard = 0;
            var left = null, top = null, right = null, bottom = null, edges = 0;
            while (edge && guard++ < 128) {
                var vertex = edge.getVertex();
                edges++;
                if (left === null || vertex.x < left) left = vertex.x;
                if (top === null || vertex.y < top) top = vertex.y;
                if (right === null || vertex.x > right) right = vertex.x;
                if (bottom === null || vertex.y > bottom) bottom = vertex.y;
                edge = edge.getNext();
                if (edge && String(edge.id) === String(firstId)) break;
            }
            if (!edge || String(edge.id) !== String(firstId)) throw new Error("mask contour did not close");
            return [left, top, right, bottom, edges];
        }
        /** Reads one contour's vertices in walk order.
         * @param contour Interior contour.
         * @returns Semicolon-separated x,y pairs.
         */
        function contourPointsText(contour) {
            var edge = contour.getHalfEdge(), firstId = edge && edge.id, guard = 0, parts = [];
            while (edge && guard++ < 128) {
                var vertex = edge.getVertex();
                parts.push(vertex.x + "," + vertex.y);
                edge = edge.getNext();
                if (edge && String(edge.id) === String(firstId)) break;
            }
            if (!edge || String(edge.id) !== String(firstId)) throw new Error("mask contour did not close");
            return parts.join(";");
        }
        /** Reads the post-restore fixture rows.
         * @returns Tab-delimited layer, instance, contour and masked rows.
         */
        var readFixtureRows = function () {
            var stage = doc.getTimeline(), rows = [];
            var stageIndex = findLayer("inst_multi");
            if (stageIndex < 0) throw new Error("stage layer missing");
            var stageElement = stage.layers[stageIndex].frames[0].elements[0];
            rows.push(["stagePose", matrixRow(stageElement), String(stageElement.x), String(stageElement.y)].join(TAB));
            var outerItem = stageElement.libraryItem, outer = outerItem.timeline;
            rows.push(["outer", String(outerItem.name), String(outerItem.itemType),
                String(outer.frameCount), String(outer.layers.length)].join(TAB));
            for (var layerIndex = 0; layerIndex < outer.layers.length; layerIndex++) {
                var layer = outer.layers[layerIndex], parent = null;
                try { parent = layer.parentLayer || null; } catch (parentError) { parent = null; }
                rows.push(["outerLayer", layerIndex, layer.name, String(layer.layerType),
                    parent ? String(parent.name) : "",
                    String(layer.frames[0].elements ? layer.frames[0].elements.length : 0)].join(TAB));
            }
            var maskIndex = timelineLayer(outer, "mask_shape");
            var maskElement = outer.layers[maskIndex].frames[0].elements[0];
            var innerItem = maskElement.libraryItem, inner = innerItem.timeline;
            rows.push(["maskInstance", String(innerItem.name), String(innerItem.itemType),
                matrixRow(maskElement)].join(TAB));
            var innerElement = inner.layers[0].frames[0].elements[0];
            rows.push(["inner", String(inner.frameCount), String(inner.layers.length),
                String(inner.layers[0].layerType), matrixRow(innerElement)].join(TAB));
            var shape = innerElement.contours ? innerElement : innerElement.shape;
            var contourIndex = 0;
            for (var index = 0; index < shape.contours.length; index++) {
                var contour = shape.contours[index];
                if (!contour.interior) continue;
                var style = String(contour.fill && contour.fill.style);
                var bounds = contourBounds(contour);
                rows.push(["contour", contourIndex, style, bounds[0], bounds[1], bounds[2], bounds[3], bounds[4],
                    contourPointsText(contour)].join(TAB));
                contourIndex++;
            }
            var maskedElement = outer.layers[timelineLayer(outer, "masked_shape")].frames[0].elements[0];
            rows.push(["masked", solidHull(maskedElement)].join(TAB));
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height),
                String(doc.type)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            if (!doc.library.addNewItem(INNER_TYPE, "g_mask_multi")) throw new Error("g_mask_multi not created");
            doc.library.editItem("g_mask_multi");
            var inner = doc.getTimeline();
            inner.currentLayer = 0;
            inner.currentFrame = 0;
            doc.selectNone();
            fill.style = "solid";
            fill.color = "#00FF00";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            var maskPath = fl.drawingLayer.newPath();
            addFilledRectContour(maskPath, RING);
            maskPath.newContour();
            addHoleRectContour(maskPath, HOLE);
            maskPath.newContour();
            addFilledRectContour(maskPath, RECT_A);
            maskPath.newContour();
            addFilledRectContour(maskPath, RECT_B);
            maskPath.makeShape(false, true);
            doc.selectNone();
            doc.exitEditMode();
            if (!doc.library.addNewItem("graphic", "sym_multi")) throw new Error("sym_multi not created");
            doc.library.editItem("sym_multi");
            var outer = doc.getTimeline();
            outer.currentLayer = 0;
            outer.currentFrame = 0;
            outer.layers[0].name = "masked_shape";
            drawRect(MASKED, "#0000FF");
            outer.currentLayer = findLayer("masked_shape");
            outer.currentFrame = 0;
            outer.addNewLayer("mask_shape", "mask", true);
            outer.layers[findLayer("masked_shape")].layerType = "masked";
            outer.currentLayer = findLayer("mask_shape");
            outer.currentFrame = 0;
            doc.selectNone();
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, "g_mask_multi")) throw new Error("mask instance not placed");
            var maskElement = outer.layers[findLayer("mask_shape")].frames[0].elements[0];
            maskElement.x = POSE.x;
            maskElement.y = POSE.y;
            doc.selectNone();
            doc.exitEditMode();
            var stage = doc.getTimeline();
            stage.currentLayer = 0;
            stage.currentFrame = 0;
            stage.layers[0].name = "inst_multi";
            doc.selectNone();
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, "sym_multi")) throw new Error("sym_multi not placed");
            var stageElement = stage.layers[0].frames[0].elements[0];
            stageElement.x = STAGE.x;
            stageElement.y = STAGE.y;
            stage.currentFrame = 0;
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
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
        doc.selectNone();
        return readFixtureRows();
    })()`;
}

/**
 * Reads the multi-contour instance mask fixture's symbol-local mask contours and pose.
 * @param {string} readback Tab-delimited fixture readback.
 * @returns {{ pose: Matrix, contours: { style: string, rect: Rect, quad: Quad }[] }} Parsed mask entries.
 */
export function instanceMultiContourMaskPoses(readback) {
    const rows = readbackRows(readback);
    const instance = rows("maskInstance")[0];
    assert.ok(instance, "the mask instance row exists");
    const pose = poseMatrix(instance, 3);
    const contours = rows("contour").map((row) => {
        const rect = rowRectAt(row, 3);
        const points = String(row[8])
            .split(";")
            .map((pair) => pair.split(",").map(Number));
        const quad = /** @type {Quad} */ (
            points.map(([x, y]) => [pose.a * x + pose.c * y + pose.tx, pose.b * x + pose.d * y + pose.ty])
        );
        return { style: row[2], rect, quad };
    });
    return { pose, contours };
}

/**
 * Asserts the multi-contour instance mask readback: one normal inner layer/shape with three filled
 * contours and one hole, a translation pose, the mask/masked pair and the masked rectangle.
 * @param {string} readback Tab-delimited fixture readback.
 * @param {string} [expectedItemType] Expected mask symbol item type (default `graphic`).
 * @returns {{ pose: Matrix, contours: { style: string, rect: Rect, quad: Quad }[] }} Parsed entries.
 */
export function assertInstanceMultiContourMaskReadback(readback, expectedItemType = "graphic") {
    const rows = readbackRows(readback);
    const document = rows("document")[0];
    assert.ok(document, "the fixture document reads back");
    assert.equal(document[1]?.toUpperCase(), "#FFFFFF");
    assert.equal(document[2], String(WIDTH));
    assert.equal(document[3], String(HEIGHT));
    assert.equal(document[4], "htmlcanvas");
    const outer = rows("outer")[0];
    assert.ok(outer, "the outer definition reads back");
    assert.equal(outer[1], "sym_multi");
    assert.equal(outer[2], "graphic");
    assert.equal(outer[3], "1");
    assert.equal(outer[4], "2");
    const layers = rows("outerLayer");
    const maskLayer = layers.find((row) => row[2] === "mask_shape");
    const maskedLayer = layers.find((row) => row[2] === "masked_shape");
    assert.ok(maskLayer && maskedLayer, "both outer layers read back");
    assert.equal(maskLayer[3], "mask");
    assert.equal(maskedLayer[3], "masked");
    assert.equal(maskedLayer[4], "mask_shape");
    assert.equal(maskLayer[5], "1");
    const inner = rows("inner")[0];
    assert.ok(inner, "the inner definition reads back");
    assert.equal(inner[1], "1", "the inner item holds one frame");
    assert.equal(inner[2], "1", "the inner item holds one layer");
    assert.equal(inner[3], "normal");
    const instance = rows("maskInstance")[0];
    assert.equal(instance[1], "g_mask_multi", "the inner mask item name");
    assert.equal(instance[2], expectedItemType, "the inner mask item type");
    const pose = poseMatrix(instance, 3);
    assert.deepEqual(pose, { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 40 });
    const expected = [
        { style: "solid", rect: MASK_INSTANCE_MULTI_RING_RECT },
        { style: "noFill", rect: MASK_INSTANCE_MULTI_HOLE_RECT },
        { style: "solid", rect: MASK_INSTANCE_MULTI_RECT_A },
        { style: "solid", rect: MASK_INSTANCE_MULTI_RECT_B },
    ];
    const contours = rows("contour");
    assert.equal(contours.length, expected.length, `the inner shape keeps its contours: ${JSON.stringify(contours)}`);
    assert.equal(contours.filter((row) => row[2] === "solid").length, 3, "three filled contours read back");
    assert.equal(contours.filter((row) => row[2] === "noFill").length, 1, "one no-fill hole reads back");
    // Animate may reorder the authored drawingLayer contours; match each expected contour by its
    // style and bounds, then read the order from Animate for the export assertions.
    for (const entry of expected) {
        const match = contours.find((row) => row[2] === entry.style && sameRect(rowRectAt(row, 3), entry.rect, 0.05));
        assert.ok(
            match,
            `a ${entry.style} contour reads back at ${JSON.stringify(entry.rect)}: ${JSON.stringify(contours)}`,
        );
        assert.equal(Number(match[7]), 4, `the ${entry.style} contour keeps four edges`);
    }
    const maskedRow = rows("masked")[0];
    assert.ok(maskedRow, "the masked rectangle reads back");
    const maskedHull = String(maskedRow[1]).split(",").map(Number);
    assert.ok(
        sameRect(
            { left: maskedHull[0], top: maskedHull[1], right: maskedHull[2], bottom: maskedHull[3] },
            MASK_INSTANCE_MULTI_MASKED_RECT,
            0.01,
        ),
    );
    return instanceMultiContourMaskPoses(readback);
}

/**
 * Asserts the exported comp writes the readback contours as three additive and one subtractive
 * mask entry, each translated by the instance pose.
 * @param {LottieAnimation & { assets?: { id: string, layers: LottieLayer[] }[] }} animation Exported JSON.
 * @param {{ contours: { style: string, quad: Quad }[] }} poses Readback contours.
 * @returns {void}
 */
export function assertInstanceMultiContourMaskJson(animation, poses) {
    const asset = (animation.assets ?? []).find((candidate) => candidate.id === "comp_sym_multi");
    assert.ok(asset, "the multi-contour mask comp exists");
    const layer = asset.layers.find((candidate) => candidate.hasMask === true);
    assert.ok(layer, "the comp's masked layer carries hasMask");
    const masks = layer.masksProperties ?? [];
    assert.deepEqual(
        masks.map((mask) => mask.mode),
        ["a", "a", "a", "s"],
    );
    const adds = poses.contours.filter((contour) => contour.style === "solid");
    const holes = poses.contours.filter((contour) => contour.style === "noFill");
    const ordered = [...adds, ...holes];
    for (const [index, mask] of masks.entries()) {
        const exported = /** @type {Path} */ (mask.pt.k).v;
        const expected = ordered[index].quad;
        assert.equal(exported.length, expected.length, `mask ${index} keeps four vertices`);
        for (const [pointIndex, point] of exported.entries()) {
            assert.ok(
                Math.abs(expected[pointIndex][0] - point[0]) <= 0.5 &&
                    Math.abs(expected[pointIndex][1] - point[1]) <= 0.5,
                `mask ${index} vertex ${pointIndex} is the posed contour`,
            );
        }
    }
}

/**
 * Asserts the fixed pixel probes of one captured multi-contour instance mask frame.
 * @param {PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
 * @returns {void}
 */
export function assertInstanceMultiContourMaskFramePng(png, label) {
    const { rgb } = whiteForeground(png);
    for (const [name, point] of Object.entries(MASK_INSTANCE_MULTI_PROBES)) {
        const offset = (png.width * point.y + point.x) * 3;
        const expected = name === "hole" || name === "outside" ? [255, 255, 255] : [0, 0, 255];
        assert.deepEqual(
            [rgb[offset], rgb[offset + 1], rgb[offset + 2]],
            expected,
            `${label}: ${name} probe at (${point.x},${point.y})`,
        );
    }
}

/**
 * Builds one disposable Canvas document with a multi-contour Graphic mask instance, asserts its
 * readback, exports it, checks the comp mask entries, publishes it and compares the published clip
 * with lottie-web.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @param {string} [innerItemType] Symbol item type of the mask instance (default `graphic`).
 * @returns {Promise<void>} Resolves when the instance multi-contour mask case is recorded.
 */
async function runMaskInstanceMultiContourCase(ctx, maskDir, innerItemType = "graphic") {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const suffix = innerItemType === "movie clip" ? "-mc" : "";
    const instanceDir = join(maskDir, `instance-multi${suffix}`);
    const documentName = `${MASK_INSTANCE_MULTI_DOCUMENT_NAME}${suffix}`;
    await Promise.all([
        mkdir(join(instanceDir, "lottie"), { recursive: true }),
        mkdir(join(instanceDir, "lottie-png"), { recursive: true }),
        mkdir(join(instanceDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(instanceDir, `${documentName}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(
            buildInstanceMultiContourMaskFixtureCode(document.pathURI, innerItemType),
            `create multi-contour ${innerItemType} instance mask fixture`,
        ),
    );
    await writeFile(join(instanceDir, "fixture-readback.tsv"), `${readback}\n`);
    const poses = assertInstanceMultiContourMaskReadback(readback, innerItemType);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(instanceDir, "lottie") }),
        "export_lottie multi-contour instance mask",
    );
    assert.equal(exported.frameCount, MASK_INSTANCE_MULTI_FRAMES);
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the multi-contour instance mask reports no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertInstanceMultiContourMaskJson(animation, poses);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas multi-contour instance mask movie",
    );
    assert.equal(published.ok, true);
    const htmlPath = join(instanceDir, `${documentName}.html`);
    assert.ok((await readFile(htmlPath).catch(() => null)) !== null, `publish wrote no HTML: ${htmlPath}`);
    const capture = await capturePublishedFrames(
        htmlPath,
        instanceDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_INSTANCE_MULTI_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: instanceDir,
            renderedDir: join(instanceDir, "lottie-png"),
            differenceDir: join(instanceDir, "difference-png"),
            logPath,
            frameCount: MASK_INSTANCE_MULTI_FRAMES,
        },
    );
    assertInstanceMultiContourMaskFramePng(
        PNG.sync.read(await readFile(capture.framePaths[0])),
        "the published Canvas movie",
    );
    assertInstanceMultiContourMaskFramePng(
        PNG.sync.read(await readFile(join(instanceDir, "lottie-png", "frame-00.png"))),
        "the lottie-web render",
    );
    await writeFile(
        join(instanceDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                masks: poses.contours,
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(`Multi-contour ${innerItemType} instance mask read back, exported and compared (${instanceDir}).`);
}

export const MASK_SYMBOL_TWEEN_DOCUMENT_NAME = "lottie-mask-symbol-tween-smoke";
export const MASK_MOTION_TWEEN_DOCUMENT_NAME = "lottie-mask-motion-tween-smoke";
/** Exported frames of the Classic-tweened symbol mask fixture. */
export const MASK_SYMBOL_TWEEN_FRAMES = 4;
/** Mask symbol's one raw rectangle (symbol-local). */
export const MASK_SYMBOL_TWEEN_SHAPE = { left: 0, top: 0, right: 80, bottom: 60 };
/** Masked raw rectangle under the moving symbol mask (symbol-local). */
export const MASK_SYMBOL_TWEEN_MASKED_RECT = { left: 20, top: 0, right: 320, bottom: 120 };
/** Moving mask instance travel (symbol-local, translation only). */
export const MASK_SYMBOL_TWEEN_MASK_X = { start: 40, end: 200, y: 20 };
/** Content symbol's one raw rectangle (symbol-local). */
export const MASK_SYMBOL_TWEEN_CONTENT_RECT = { left: 0, top: 0, right: 60, bottom: 40 };
/** Static mask instance over the moving content (symbol-local). */
export const MASK_SYMBOL_TWEEN_CONTENT_MASK_X = { x: 20, y: 20 };
/** Moving content instance travel under the static mask (symbol-local). */
export const MASK_SYMBOL_TWEEN_CONTENT_X = { start: 0, end: 40 };
/** Stage band of each definition inside the 550x400 stage. */
export const MASK_SYMBOL_TWEEN_STAGE = { mask: { x: 20, y: 20 }, content: { x: 20, y: 240 } };

/**
 * Builds the tweened symbol mask fixture: one Graphic definition whose mask instance moves over a
 * static masked rectangle, and one whose masked Graphic content moves under a static mask. The
 * moving layer carries either a Classic span or a sampled Motion span.
 * @param {string} pathURI Exact disposable document URI.
 * @param {"classic" | "motion"} [kind] Span kind (default `classic`).
 * @param {string} [maskItemType] Mask instance symbol item type (default `graphic`).
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildSymbolTweenMaskFixtureCode(pathURI, kind = "classic", maskItemType = "graphic") {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected symbol tween mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
${kind === "motion" ? MOTION_AUTHORING_JSFL : ""}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10);
        var KIND = ${JSON.stringify(kind)};
        var MASK_ITEM = ${JSON.stringify(maskItemType === "movie clip" ? "mc_mask_inner" : "g_mask_inner")};
        var MASK_ITEM_TYPE = ${JSON.stringify(maskItemType)};
        var LAST = ${MASK_SYMBOL_TWEEN_FRAMES - 1};
        var SHAPE = ${JSON.stringify(MASK_SYMBOL_TWEEN_SHAPE)};
        var MASKED = ${JSON.stringify(MASK_SYMBOL_TWEEN_MASKED_RECT)};
        var CONTENT = ${JSON.stringify(MASK_SYMBOL_TWEEN_CONTENT_RECT)};
        var MASK_X = ${JSON.stringify(MASK_SYMBOL_TWEEN_MASK_X)};
        var CONTENT_MASK = ${JSON.stringify(MASK_SYMBOL_TWEEN_CONTENT_MASK_X)};
        var CONTENT_X = ${JSON.stringify(MASK_SYMBOL_TWEEN_CONTENT_X)};
        var STAGE = ${JSON.stringify(MASK_SYMBOL_TWEEN_STAGE)};
        /** Extends one layer to the last exported frame with its own keyframe.
         * @param timeline Timeline holding the layer.
         * @param layerIndex Zero-based layer.
         * @returns Nothing.
         */
        function extendLayer(timeline, layerIndex) {
            timeline.currentLayer = layerIndex;
            timeline.currentFrame = LAST;
            timeline.insertKeyframe(LAST);
        }
        /** Turns one placed instance into a Classic or Motion translation span from its current pose.
         * @param timeline Timeline holding the layer.
         * @param layerIndex Zero-based layer.
         * @param endX End pose x.
         * @param endY End pose y.
         * @returns Nothing.
         */
        function authorSpan(timeline, layerIndex, endX, endY) {
            timeline.currentLayer = layerIndex;
            timeline.currentFrame = 0;
            var startElement = timeline.layers[layerIndex].frames[0].elements[0];
            var startX = Number(startElement.x), startY = Number(startElement.y);
            timeline.currentLayer = layerIndex;
            timeline.currentFrame = LAST;
            var endElement = timeline.layers[layerIndex].frames[LAST].elements[0];
            endElement.x = endX;
            endElement.y = endY;
            timeline.currentLayer = layerIndex;
            timeline.currentFrame = 0;
            doc.selection = [];
            if (KIND === "motion") {
                // Motion is sampled per frame; the channels carry translation only.
                timeline.createMotionObject(0, LAST + 1);
                authorMotion(timeline, layerIndex,
                    { Motion_X: [0, endX - startX], Motion_Y: [0, endY - startY] }, 0, LAST);
            } else {
                timeline.createMotionTween(0, LAST);
                timeline.layers[layerIndex].frames[0].tweenEasing = 0;
            }
            doc.selectNone();
        }
        /** Adds the mask layer above the masked layer and marks the masked layer.
         * @param timeline Timeline holding the pair.
         * @returns Zero-based mask layer index.
         */
        function addMaskLayer(timeline) {
            var maskedIndex = timelineLayer(timeline, "masked_shape");
            timeline.currentLayer = maskedIndex;
            timeline.currentFrame = 0;
            timeline.addNewLayer("mask_shape", "mask", true);
            timeline.layers[timelineLayer(timeline, "masked_shape")].layerType = "masked";
            return timelineLayer(timeline, "mask_shape");
        }
        /** Authors the mask-side definition: moving mask instance over a static masked rectangle.
         * @returns Nothing.
         */
        function authorMaskMove() {
            var outer = openItem("graphic", "sym_mask_tween");
            outer.currentLayer = 0;
            outer.currentFrame = 0;
            outer.layers[0].name = "masked_shape";
            drawRect(MASKED, "#0000FF");
            extendLayer(outer, timelineLayer(outer, "masked_shape"));
            var maskIndex = addMaskLayer(outer);
            var element = placeItem(outer, maskIndex, MASK_ITEM);
            element.x = MASK_X.start;
            element.y = MASK_X.y;
            extendLayer(outer, maskIndex);
            authorSpan(outer, maskIndex, MASK_X.end, MASK_X.y);
            doc.selectNone();
            doc.exitEditMode();
        }
        /** Authors the masked-side definition: moving Graphic content under a static mask instance.
         * @returns Nothing.
         */
        function authorContentMove() {
            var outer = openItem("graphic", "sym_content_tween");
            outer.currentLayer = 0;
            outer.currentFrame = 0;
            outer.layers[0].name = "masked_shape";
            var content = placeItem(outer, 0, "g_content_inner");
            content.x = CONTENT_X.start;
            content.y = 0;
            extendLayer(outer, 0);
            authorSpan(outer, 0, CONTENT_X.end, 0);
            var maskIndex = addMaskLayer(outer);
            var mask = placeItem(outer, maskIndex, "g_mask_inner");
            mask.x = CONTENT_MASK.x;
            mask.y = CONTENT_MASK.y;
            extendLayer(outer, maskIndex);
            doc.selectNone();
            doc.exitEditMode();
        }
        /** Places one definition on its own stage layer.
         * @param stage Stage timeline.
         * @param layerName New stage layer name.
         * @param itemName Library item.
         * @param pose Stage translation.
         * @returns Nothing.
         */
        function placeOnStage(stage, layerName, itemName, pose) {
            stage.addNewLayer(layerName, "normal", true);
            var layerIndex = timelineLayer(stage, layerName);
            var element = placeItem(stage, layerIndex, itemName);
            element.x = pose.x;
            element.y = pose.y;
            extendLayer(stage, layerIndex);
        }
        var rows = [];
        /** Reads the fixture back without entering a Library timeline.
         * @returns Tab-delimited rows.
         */
        var readFixtureRows = function () {
            var stage = doc.getTimeline(), definitions = ["sym_mask_tween", "sym_content_tween"];
            var tags = ["mask", "content"], stageNames = ["inst_mask", "inst_content"];
            for (var caseIndex = 0; caseIndex < definitions.length; caseIndex++) {
                var tag = tags[caseIndex];
                var stageElement = stage.layers[timelineLayer(stage, stageNames[caseIndex])].frames[0].elements[0];
                rows.push(["stagePose", tag, matrixRow(stageElement)].join(TAB));
                var outerItem = stageElement.libraryItem, outer = outerItem.timeline;
                rows.push(["outer", tag, String(outerItem.name), String(outerItem.itemType), String(outer.frameCount)].join(TAB));
                for (var layerIndex = 0; layerIndex < outer.layers.length; layerIndex++) {
                    var layer = outer.layers[layerIndex], parent = null;
                    try { parent = layer.parentLayer || null; } catch (parentError) { parent = null; }
                    rows.push(["layer", tag, layer.name, String(layer.layerType),
                        parent ? String(parent.name) : "",
                        String(layer.frames[0].elements ? layer.frames[0].elements.length : 0)].join(TAB));
                }
                var tweenName = tag === "mask" ? "mask_shape" : "masked_shape";
                var tweenIndex = timelineLayer(outer, tweenName);
                var spanFrame = outer.layers[tweenIndex].frames[0];
                rows.push(["span", tag, String(spanFrame.startFrame), String(spanFrame.duration),
                    String(spanFrame.tweenType), String(spanFrame.tweenEasing)].join(TAB));
                var poseFrames = [0, LAST];
                for (var poseIndex = 0; poseIndex < poseFrames.length; poseIndex++) {
                    var poseFrame = outer.layers[tweenIndex].frames[poseFrames[poseIndex]];
                    var poseElement = poseFrame.elements[0];
                    rows.push(["pose", tag, String(poseFrames[poseIndex]), matrixRow(poseElement),
                        String(poseElement.x), String(poseElement.y), String(poseFrame.tweenType),
                        String(poseFrame.startFrame)].join(TAB));
                }
                var maskElement = outer.layers[timelineLayer(outer, "mask_shape")].frames[0].elements[0];
                rows.push(["maskInstance", tag, matrixRow(maskElement),
                    String(maskElement.libraryItem.name), String(maskElement.libraryItem.itemType)].join(TAB));
                var maskedElement = outer.layers[timelineLayer(outer, "masked_shape")].frames[0].elements[0];
                rows.push(["masked", tag, maskedElement.instanceType === "symbol" ? "instance" : "shape",
                    matrixRow(maskedElement), solidHull(maskedElement)].join(TAB));
            }
            var innerNames = ["g_mask_inner", "g_content_inner"];
            if (MASK_ITEM_TYPE === "movie clip") innerNames.push("mc_mask_inner");
            for (var innerIndex = 0; innerIndex < innerNames.length; innerIndex++) {
                var item = null;
                for (var libraryIndex = 0; libraryIndex < doc.library.items.length; libraryIndex++) {
                    if (doc.library.items[libraryIndex].name === innerNames[innerIndex]) item = doc.library.items[libraryIndex];
                }
                if (!item) throw new Error(innerNames[innerIndex] + " missing");
                var innerTimeline = item.timeline;
                var innerElement = innerTimeline.layers[0].frames[0].elements[0];
                rows.push(["inner", innerNames[innerIndex], String(innerTimeline.frameCount),
                    matrixRow(innerElement), solidHull(innerElement)].join(TAB));
            }
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height),
                String(doc.type), String(stage.frameCount)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            var inner = openItem("graphic", "g_mask_inner");
            drawRect(SHAPE, "#FF00FF");
            doc.exitEditMode();
            if (MASK_ITEM_TYPE === "movie clip") {
                inner = openItem("movie clip", "mc_mask_inner");
                drawRect(SHAPE, "#FF00FF");
                doc.exitEditMode();
            }
            inner = openItem("graphic", "g_content_inner");
            drawRect(CONTENT, "#0000FF");
            doc.exitEditMode();
            authorMaskMove();
            authorContentMove();
            var stage = doc.getTimeline();
            stage.currentFrame = 0;
            placeOnStage(stage, "inst_mask", "sym_mask_tween", STAGE.mask);
            placeOnStage(stage, "inst_content", "sym_content_tween", STAGE.content);
            stage.currentFrame = 0;
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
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
        doc.selectNone();
        return readFixtureRows();
    })()`;
}

/**
 * Reads the expected mask and content windows of the Classic-tweened symbol mask fixture.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @param {string} [maskInnerName] Mask symbol item name to read (default `g_mask_inner`).
 * @returns {Record<string, { startQuad: PointPair[], endQuad: PointPair[], staticWindow: PointPair[],
 *     localStart: PointPair[], localEnd: PointPair[], localStatic: PointPair[], layerName: string }>} Per-case
 *     windows (tags `mask` and `content`); the `Quad`/`Window` fields are in stage coordinates for the
 *     pixel probes and the `local*` fields are symbol-local, as the comp's mask rows are written.
 */
export function symbolTweenMaskPoses(readback, maskInnerName = "g_mask_inner") {
    const rows = readbackRows(readback);
    /** Reads one inner-definition readback row.
     * @param {string} name Library item name.
     * @returns {string[]} The row.
     */
    const inner = (name) => /** @type {string[]} */ (rows("inner").find((row) => row[1] === name));
    const maskInner = inner(maskInnerName);
    const contentInner = inner("g_content_inner");
    assert.ok(maskInner && contentInner, "both inner definitions read back");
    const maskHull = rowRectAt(String(maskInner[4]).split(","), 0);
    const contentHull = rowRectAt(String(contentInner[4]).split(","), 0);
    const maskInnerMatrix = poseMatrix(maskInner, 3);
    const contentInnerMatrix = poseMatrix(contentInner, 3);
    /** @type {Record<string, { startQuad: PointPair[], endQuad: PointPair[], staticWindow: PointPair[], localStart: PointPair[], localEnd: PointPair[], localStatic: PointPair[], layerName: string }>} */
    const result = {};
    /** @type {[string, Rect, Matrix, string][]} */
    const cases = [
        ["mask", maskHull, maskInnerMatrix, "mask_shape"],
        ["content", contentHull, contentInnerMatrix, "masked_shape"],
    ];
    for (const [tag, hull, innerMatrix, layerName] of cases) {
        const stage = poseMatrix(/** @type {string[]} */ (rows("stagePose").find((row) => row[1] === tag)), 2);
        const tweenPoses = rows("pose").filter((row) => row[1] === tag);
        const startPose = poseMatrix(/** @type {string[]} */ (tweenPoses.find((row) => row[2] === "0")), 3);
        const endPose = poseMatrix(
            /** @type {string[]} */ (tweenPoses.find((row) => row[2] === String(MASK_SYMBOL_TWEEN_FRAMES - 1))),
            3,
        );
        /** Places one pose over the inner contour in symbol-local coordinates.
         * @param {Matrix} pose Instance pose.
         * @returns {PointPair[]} Symbol-local quad.
         */
        const localQuad = (pose) => stageQuad(hull, composeMatrix(pose, innerMatrix));
        /** Places one pose over the inner contour and the stage placement.
         * @param {Matrix} pose Instance pose.
         * @returns {PointPair[]} Stage-space quad.
         */
        const quad = (pose) => stageQuad(hull, composeMatrix(stage, composeMatrix(pose, innerMatrix)));
        // The pair's own mask element: the moving instance on the mask side, the static instance on
        // the content side.
        const maskElement = poseMatrix(/** @type {string[]} */ (rows("maskInstance").find((row) => row[1] === tag)), 2);
        // The pair's mask element always places the mask symbol's own contour, so its window uses
        // that definition's hull, not the moving content's.
        /** Places the mask element's pose over the mask symbol's own contour.
         * @param {Matrix} pose Mask element pose.
         * @returns {PointPair[]} Symbol-local mask window.
         */
        const maskWindow = (pose) => stageQuad(maskHull, composeMatrix(pose, maskInnerMatrix));
        result[tag] = {
            startQuad: quad(startPose),
            endQuad: quad(endPose),
            staticWindow: stageQuad(maskHull, composeMatrix(stage, composeMatrix(maskElement, maskInnerMatrix))),
            localStart: localQuad(startPose),
            localEnd: localQuad(endPose),
            localStatic: maskWindow(maskElement),
            layerName,
        };
    }
    return result;
}

/**
 * Asserts the tweened symbol mask readback: two four-frame definitions with one mask pair each, a
 * Classic or Motion span on the moving layer and its terminal keyframe pose.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @param {"classic" | "motion"} [kind] Span kind (default `classic`).
 * @param {string} [maskItemType] Mask instance symbol item type (default `graphic`).
 * @returns {ReturnType<typeof symbolTweenMaskPoses>} Expected windows per case.
 */
export function assertSymbolTweenMaskReadback(readback, kind = "classic", maskItemType = "graphic") {
    const maskInnerName = maskItemType === "movie clip" ? "mc_mask_inner" : "g_mask_inner";
    const rows = readbackRows(readback);
    for (const tag of ["mask", "content"]) {
        const outer = rows("outer").find((row) => row[1] === tag);
        assert.ok(outer, `${tag}: outer definition reads back`);
        assert.equal(outer[3], "graphic", `${tag}: outer item type`);
        assert.equal(Number(outer[4]), MASK_SYMBOL_TWEEN_FRAMES, `${tag}: the definition holds every exported frame`);
        const layers = rows("layer").filter((row) => row[1] === tag);
        const maskLayer = layers.find((row) => row[2] === "mask_shape");
        const maskedLayer = layers.find((row) => row[2] === "masked_shape");
        assert.ok(maskLayer && maskedLayer, `${tag}: both pair layers read back`);
        assert.equal(maskLayer[3], "mask", `${tag}: mask layer type`);
        assert.equal(maskedLayer[3], "masked", `${tag}: masked layer type`);
        assert.equal(maskedLayer[4], "mask_shape", `${tag}: masked layer parent is the mask layer`);
        const maskInstance = rows("maskInstance").find((row) => row[1] === tag);
        assert.ok(maskInstance, `${tag}: mask instance reads back`);
        if (tag === "mask") {
            assert.equal(maskInstance[4], maskItemType, "the mask item type reads back");
        }
        const span = rows("span").find((row) => row[1] === tag);
        assert.ok(span, `${tag}: the moving layer reads a span`);
        assert.equal(span[2], "0", `${tag}: the span starts at frame 0`);
        assert.equal(Number(span[3]), MASK_SYMBOL_TWEEN_FRAMES - 1, `${tag}: the span holds the moving frames`);
        assert.equal(span[4], kind === "motion" ? "motion object" : "motion", `${tag}: the span kind reads back`);
        const poses = rows("pose").filter((row) => row[1] === tag);
        const first = poses.find((row) => row[2] === "0");
        const terminal = poses.find((row) => row[2] === String(MASK_SYMBOL_TWEEN_FRAMES - 1));
        assert.ok(first && terminal, `${tag}: both endpoint poses read back`);
        assert.equal(
            terminal[6],
            kind === "motion" ? "motion object" : "none",
            `${tag}: the terminal keyframe reads the span's own tween type`,
        );
        const expectedStart = tag === "mask" ? MASK_SYMBOL_TWEEN_MASK_X.start : MASK_SYMBOL_TWEEN_CONTENT_X.start;
        const expectedEnd = tag === "mask" ? MASK_SYMBOL_TWEEN_MASK_X.end : MASK_SYMBOL_TWEEN_CONTENT_X.end;
        assert.equal(Number(first[4]), expectedStart, `${tag}: start pose x`);
        assert.equal(Number(terminal[4]), expectedEnd, `${tag}: terminal pose x`);
        const masked = rows("masked").find((row) => row[1] === tag);
        assert.ok(masked, `${tag}: masked layer content reads back`);
        if (tag === "mask") {
            assert.equal(masked[2], "shape", "the mask-side masked layer holds one raw rectangle");
            assert.ok(
                sameRect(rowRectAt(String(masked[4]).split(","), 0), MASK_SYMBOL_TWEEN_MASKED_RECT, 0.01),
                "the masked rectangle reads back",
            );
        } else {
            assert.equal(masked[2], "instance", "the masked-side content is one symbol instance");
        }
    }
    const maskInner = rows("inner").find((row) => row[1] === maskInnerName);
    const contentInner = rows("inner").find((row) => row[1] === "g_content_inner");
    assert.ok(maskInner && contentInner, "both inner definitions read back");
    assert.equal(maskInner[2], "1", "the mask symbol holds one frame");
    assert.ok(
        sameRect(rowRectAt(String(maskInner[4]).split(","), 0), MASK_SYMBOL_TWEEN_SHAPE, 0.05),
        "the mask symbol's rectangle reads back",
    );
    assert.equal(contentInner[2], "1", "the content symbol holds one frame");
    assert.ok(
        sameRect(rowRectAt(String(contentInner[4]).split(","), 0), MASK_SYMBOL_TWEEN_CONTENT_RECT, 0.05),
        "the content symbol's rectangle reads back",
    );
    const document = rows("document")[0];
    assert.equal(document[4], "htmlcanvas");
    assert.equal(Number(document[5]), MASK_SYMBOL_TWEEN_FRAMES, "the stage covers every frame");
    const poses = symbolTweenMaskPoses(readback, maskInnerName);
    // The windows must be inside the content and discriminate between frames before the live run.
    assert.ok(
        !sameRect(quadRect(poses.mask.startQuad), quadRect(poses.mask.endQuad), 10),
        "the mask-side window moves",
    );
    assert.ok(
        !sameRect(quadRect(poses.content.startQuad), quadRect(poses.content.endQuad), 10),
        "the content-side window moves",
    );
    return poses;
}

/**
 * Asserts the exported comps: the mask-side comp animates one mask entry over the readback window,
 * and the content-side comp keeps a static mask over its per-frame content.
 * @param {LottieAnimation & { assets?: { id: string, layers: LottieLayer[] }[] }} animation Exported Lottie JSON.
 * @param {ReturnType<typeof symbolTweenMaskPoses>} poses Expected windows per case.
 * @param {"classic" | "motion"} [kind] Span kind (default `classic`); a Motion mask must advance on
 *     every frame because its sampled poses, not a stale element matrix, feed the keys.
 * @returns {void}
 */
export function assertSymbolTweenMaskJson(animation, poses, kind = "classic") {
    const last = MASK_SYMBOL_TWEEN_FRAMES - 1;
    const maskAsset = (animation.assets ?? []).find((candidate) => candidate.id === "comp_sym_mask_tween");
    const contentAsset = (animation.assets ?? []).find((candidate) => candidate.id === "comp_sym_content_tween");
    assert.ok(maskAsset && contentAsset, "both definitions export their own comp");
    const maskLayer = maskAsset.layers.find((layer) => layer.hasMask === true);
    assert.ok(maskLayer, "the mask-side comp keeps the pair");
    const maskProperty = maskLayer.masksProperties?.[0];
    assert.ok(maskProperty, "the mask-side comp carries one mask entry");
    assert.equal(maskProperty.mode, "a");
    assert.equal(maskProperty.pt.a, 1, "a Classic-tweened symbol mask writes per-frame keys");
    const keys = /** @type {PathKey[]} */ (maskProperty.pt.k);
    assert.equal(keys.length, MASK_SYMBOL_TWEEN_FRAMES + 1, "one mask key per frame plus the closing key");
    assert.deepEqual(
        keys.slice(0, MASK_SYMBOL_TWEEN_FRAMES).map((key) => key.t),
        Array.from({ length: MASK_SYMBOL_TWEEN_FRAMES }, (_, frame) => frame),
        "the mask keys name every exported frame",
    );
    assert.ok(
        keys.slice(0, MASK_SYMBOL_TWEEN_FRAMES).every((key) => key.h === 1),
        "the mask keys hold",
    );
    if (kind === "motion") {
        // A sampled Motion span advances the window every frame; a stale matrix would repeat frame 0.
        const leftEdges = keys.slice(0, MASK_SYMBOL_TWEEN_FRAMES).map((key) => pathBounds(key.s[0]).left);
        for (let index = 1; index < leftEdges.length; index++) {
            assert.ok(
                leftEdges[index] > leftEdges[index - 1] + 1,
                `the Motion mask advances on frame ${index}: ${JSON.stringify(leftEdges)}`,
            );
        }
    }
    // The comp's K row is symbol-local, so the expected window must not carry the stage placement.
    assert.ok(
        sameRect(pathBounds(keys[0].s[0]), quadRect(poses.mask.localStart), 1),
        "the first mask key uses the start pose",
    );
    assert.ok(
        sameRect(pathBounds(keys[last].s[0]), quadRect(poses.mask.localEnd), 1),
        "the last mask key uses the terminal pose",
    );
    const contentLayer = contentAsset.layers.find((layer) => layer.hasMask === true);
    assert.ok(contentLayer, "the content-side comp keeps the pair");
    const contentMask = contentLayer.masksProperties?.[0];
    assert.ok(contentMask, "the content-side comp carries one mask entry");
    assert.equal(contentMask.pt.a, 0, "the static mask stays one path value");
    assert.ok(
        sameRect(pathBounds(/** @type {Path} */ (contentMask.pt.k)), quadRect(poses.content.localStatic), 1),
        "the content-side mask window matches the static instance",
    );
    const content = /** @type {ShapeItem[]} */ (shapeItems(contentLayer)).find(({ ty }) => ty === "sh");
    assert.ok(content, "the moving content keeps its contour");
    assert.equal(content.ks.a, 1, "the moving content writes one key per frame");
}

/**
 * Builds one disposable Canvas document with a Classic- or Motion-tweened mask instance and the same
 * on the masked instance inside Graphic definitions, asserts the readback and the exported comps,
 * publishes it and compares the published clip with lottie-web on every frame.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @param {"classic" | "motion"} [kind] Span kind (default `classic`).
 * @param {string} [maskItemType] Mask instance symbol item type (default `graphic`).
 * @returns {Promise<void>} Resolves when the tweened symbol mask case is recorded.
 */
async function runMaskSymbolTweenCase(ctx, maskDir, kind = "classic", maskItemType = "graphic") {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const motion = kind === "motion";
    const suffix = maskItemType === "movie clip" ? "-mc" : "";
    const tweenDir = join(maskDir, motion ? "motion-tween" : `symbol-tween${suffix}`);
    const documentName = motion ? MASK_MOTION_TWEEN_DOCUMENT_NAME : `${MASK_SYMBOL_TWEEN_DOCUMENT_NAME}${suffix}`;
    let label = "Classic";
    if (motion) {
        label = "Motion";
    } else if (maskItemType === "movie clip") {
        label = "Classic MC";
    }
    await Promise.all([
        mkdir(join(tweenDir, "lottie"), { recursive: true }),
        mkdir(join(tweenDir, "lottie-png"), { recursive: true }),
        mkdir(join(tweenDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(tweenDir, `${documentName}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(
            buildSymbolTweenMaskFixtureCode(document.pathURI, kind, maskItemType),
            `create ${label} tween mask fixture`,
        ),
    );
    await writeFile(join(tweenDir, "fixture-readback.tsv"), `${readback}\n`);
    const poses = assertSymbolTweenMaskReadback(readback, kind, maskItemType);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(tweenDir, "lottie") }),
        `export_lottie ${label} tween mask`,
    );
    assert.equal(exported.frameCount, MASK_SYMBOL_TWEEN_FRAMES, "the tween mask fixture exports every frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported ${label} tween masks report no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertSymbolTweenMaskJson(animation, poses, kind);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        `publish Canvas ${label} tween mask movie`,
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(tweenDir, `${documentName}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        tweenDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_SYMBOL_TWEEN_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: tweenDir,
            renderedDir: join(tweenDir, "lottie-png"),
            differenceDir: join(tweenDir, "difference-png"),
            logPath,
            frameCount: MASK_SYMBOL_TWEEN_FRAMES,
        },
    );
    const blue = [0, 0, 255];
    const white = [255, 255, 255];
    /** @type {PointPair} */
    const maskStartCenter = /** @type {PointPair} */ (quadCenter(poses.mask.startQuad).map(Math.round));
    /** @type {PointPair} */
    const maskEndCenter = /** @type {PointPair} */ (quadCenter(poses.mask.endQuad).map(Math.round));
    /** @type {PointPair} */
    const outsideWindows = [MASK_SYMBOL_TWEEN_STAGE.mask.x + 312, MASK_SYMBOL_TWEEN_STAGE.mask.y + 60];
    /** @type {PointPair} */
    const contentEndOnly = [MASK_SYMBOL_TWEEN_STAGE.content.x + 90, MASK_SYMBOL_TWEEN_STAGE.content.y + 30];
    /** @type {PointPair} */
    const contentStartOnly = [MASK_SYMBOL_TWEEN_STAGE.content.x + 10, MASK_SYMBOL_TWEEN_STAGE.content.y + 30];
    /** @type {PointPair} */
    const contentBoth = [MASK_SYMBOL_TWEEN_STAGE.content.x + 50, MASK_SYMBOL_TWEEN_STAGE.content.y + 30];
    assert.ok(pointInQuad(maskStartCenter, poses.mask.startQuad), "the start window covers its centre");
    assert.ok(!pointInQuad(maskStartCenter, poses.mask.endQuad), "the start window is not the end window");
    assert.ok(!pointInQuad(contentEndOnly, poses.content.startQuad), "the content misses the probe on frame 0");
    assert.ok(pointInQuad(contentEndOnly, poses.content.endQuad), "the content covers the probe on the last frame");
    /** Reads one probe pixel of a captured or rendered frame.
     * @param {import("pngjs").PNG} png Decoded PNG.
     * @returns {(point: number[]) => number[]} Pixel reader.
     */
    const reader = (png) => {
        const { rgb } = whiteForeground(png);
        return (point) => compositedPixelAt(rgb, png.width, point[0], point[1]);
    };
    for (const [label, pngPath] of [
        ["the published Canvas movie", capture.framePaths[0]],
        ["the published Canvas movie", capture.framePaths[MASK_SYMBOL_TWEEN_FRAMES - 1]],
        ["the lottie-web render", join(tweenDir, "lottie-png", "frame-00.png")],
        [
            "the lottie-web render",
            join(tweenDir, "lottie-png", `frame-${String(MASK_SYMBOL_TWEEN_FRAMES - 1).padStart(2, "0")}.png`),
        ],
    ]) {
        const png = PNG.sync.read(await readFile(pngPath));
        const at = reader(png);
        const firstFrame = pngPath.endsWith("frame-00.png");
        assert.deepEqual(
            at(maskStartCenter),
            firstFrame ? blue : white,
            `${label} moving mask window at frame ${firstFrame ? 0 : "last"}`,
        );
        assert.deepEqual(
            at(maskEndCenter),
            firstFrame ? white : blue,
            `${label} moved mask window at frame ${firstFrame ? 0 : "last"}`,
        );
        assert.deepEqual(at(outsideWindows), white, `${label} clips outside the moving window`);
        assert.deepEqual(at(contentBoth), blue, `${label} shows the content under the static mask`);
        assert.deepEqual(at(contentStartOnly), white, `${label} clips the content left of the static mask`);
        assert.deepEqual(
            at(contentEndOnly),
            firstFrame ? white : blue,
            `${label} follows the moving content at frame ${firstFrame ? 0 : "last"}`,
        );
    }
    await writeFile(
        join(tweenDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                windows: {
                    mask: {
                        start: quadRect(poses.mask.startQuad),
                        end: quadRect(poses.mask.endQuad),
                    },
                    content: {
                        start: quadRect(poses.content.startQuad),
                        end: quadRect(poses.content.endQuad),
                        staticMask: quadRect(poses.content.staticWindow),
                    },
                },
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(`${label}-tweened symbol masks read back, exported and compared (${tweenDir}).`);
}
