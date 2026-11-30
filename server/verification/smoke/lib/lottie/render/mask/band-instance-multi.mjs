// @ts-check
// instance-multi mask band of the real-Animate Lottie smoke scenario (not in CI).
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
import { MASK_JSFL_HELPERS, poseMatrix, readbackRows, rowRectAt, sameRect, saveMaskDocument } from "./shared.mjs";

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
export async function runMaskInstanceMultiContourCase(ctx, maskDir, innerItemType = "graphic") {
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
