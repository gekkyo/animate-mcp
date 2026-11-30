// @ts-check
// instance mask band of the real-Animate Lottie smoke scenario (not in CI).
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
export async function runMaskInstanceCase(ctx, maskDir) {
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
