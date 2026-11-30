// @ts-check
// symbol-tween mask band of the real-Animate Lottie smoke scenario (not in CI).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { createSavedHtmlCanvasDocument, whiteForeground } from "../../../smoke-lib.mjs";
import { CONTOUR_HELPERS_JS } from "../../movieclip/assertions-fixtures.mjs";
import { capturePublishedFrames } from "../../movieclip/assertions-runs.mjs";
import { assertTweenDocumentUnchanged, readLottieDocumentState } from "../../tween/assertions.mjs";
import { MOTION_AUTHORING_JSFL } from "../../tween/fixtures-jsfl.mjs";
import { FRAME_RATE, HEIGHT, WIDTH } from "../fixtures.mjs";
import { requireToolSuccess, shapeItems } from "../harness.mjs";
import { renderAndCompare } from "../player.mjs";
import {
    composeMatrix,
    compositedPixelAt,
    MASK_JSFL_HELPERS,
    pathBounds,
    pointInQuad,
    poseMatrix,
    quadCenter,
    quadRect,
    readbackRows,
    rowRectAt,
    sameRect,
    saveMaskDocument,
    stageQuad,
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
export async function runMaskSymbolTweenCase(ctx, maskDir, kind = "classic", maskItemType = "graphic") {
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
