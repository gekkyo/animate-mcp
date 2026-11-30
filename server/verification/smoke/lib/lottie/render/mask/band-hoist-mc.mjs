// @ts-check
// hoist-mc mask band of the real-Animate Lottie smoke scenario (not in CI).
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
    MASK_JSFL_HELPERS,
    pathBounds,
    poseMatrix,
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
export async function runMaskHoistedMovieClipCase(ctx, maskDir) {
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
