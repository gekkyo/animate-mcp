// @ts-check
// symbol-internal mask band of the real-Animate Lottie smoke scenario (not in CI).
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
import { requireToolSuccess } from "../harness.mjs";
import { renderAndCompare } from "../player.mjs";
import {
    compositedPixelAt,
    MASK_JSFL_HELPERS,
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
export async function runMaskSymbolInternalCase(ctx, maskDir) {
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
