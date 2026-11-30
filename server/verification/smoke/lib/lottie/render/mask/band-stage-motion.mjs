// @ts-check
// stage-motion mask band of the real-Animate Lottie smoke scenario (not in CI).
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
import { requireToolSuccess } from "../harness.mjs";
import { renderAndCompare } from "../player.mjs";
import { MASK_JSFL_HELPERS, pathBounds, readbackRows, rowRectAt, sameRect, saveMaskDocument } from "./shared.mjs";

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
export async function runMaskStageMotionCase(ctx, maskDir) {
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
