// @ts-check
// shape-tween mask band of the real-Animate Lottie smoke scenario (not in CI).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { createSavedHtmlCanvasDocument, whiteForeground } from "../../../smoke-lib.mjs";
import { CONTOUR_HELPERS_JS } from "../../movieclip/assertions-fixtures.mjs";
import { capturePublishedFrames } from "../../movieclip/assertions-runs.mjs";
import { assertTweenDocumentUnchanged, readLottieDocumentState } from "../../tween/assertions.mjs";
import { FRAME_RATE, HEIGHT, WIDTH } from "../fixtures.mjs";
import { requireToolSuccess, shapeItems } from "../harness.mjs";
import { renderAndCompare } from "../player.mjs";
import {
    compositedPixelAt,
    MASK_JSFL_HELPERS,
    MASKED_COLOR,
    pathBounds,
    readbackRows,
    rowRectAt,
    sameRect,
    saveMaskDocument,
} from "./shared.mjs";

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
 * Reads the hull of a list of authored points.
 * @param {PointPair[]} points Point list.
 * @returns {Rect} Rectangle with numeric edges.
 */
export function pointsRect(points) {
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
export async function createShapeTweenMaskFixture(runValue, pathURI) {
    return String(await runValue(buildShapeTweenMaskFixtureCode(pathURI), "create shape-tween stage mask fixture"));
}

/**
 * Builds a disposable Canvas document with a Shape-tweened stage mask, asserts its Animate
 * readback, exports it, checks the animated mask JSON, publishes it and compares the published
 * clip with lottie-web on every frame (the intermediate ones included).
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the Shape-tween mask case is recorded.
 */
export async function runMaskShapeTweenCase(ctx, maskDir) {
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
