// @ts-check
// multi-contour mask band of the real-Animate Lottie smoke scenario (not in CI).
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
    insideRectRect,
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
export async function runMaskMultiContourCase(ctx, maskDir) {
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
