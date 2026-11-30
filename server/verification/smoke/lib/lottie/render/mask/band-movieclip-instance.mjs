// @ts-check
// movieclip-instance mask band of the real-Animate Lottie smoke scenario (not in CI).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { createSavedHtmlCanvasDocument } from "../../../smoke-lib.mjs";
import { CONTOUR_HELPERS_JS } from "../../movieclip/assertions-fixtures.mjs";
import { capturePublishedFrames } from "../../movieclip/assertions-runs.mjs";
import { assertTweenDocumentUnchanged, readLottieDocumentState } from "../../tween/assertions.mjs";
import { FRAME_RATE, HEIGHT, WIDTH } from "../fixtures.mjs";
import { requireToolSuccess } from "../harness.mjs";
import { renderAndCompare } from "../player.mjs";
import {
    assertMovieClipMaskFramePng,
    composeMatrix,
    MASK_JSFL_HELPERS,
    movieClipMaskProbes,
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
export async function runMaskMovieClipCase(ctx, maskDir) {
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
