// @ts-check
// moving-content mask band of the real-Animate Lottie smoke scenario (not in CI).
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
export async function runMaskMovingContentCase(ctx, maskDir) {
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
