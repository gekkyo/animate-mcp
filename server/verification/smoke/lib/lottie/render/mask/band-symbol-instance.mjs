// @ts-check
// symbol-instance mask band of the real-Animate Lottie smoke scenario (not in CI).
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

export const MASK_SYMBOL_INSTANCE_DOCUMENT_NAME = "lottie-mask-symbol-instance-smoke";

/** Exported frames of the symbol-internal instance mask fixture. */
export const MASK_SYMBOL_INSTANCE_FRAMES = 1;

/** Symbol-local blue masked rectangle inside each outer definition. */
export const MASK_SYMBOL_INSTANCE_MASKED_RECT = { left: 20, top: 20, right: 460, bottom: 160 };

/** The inner mask symbol's one raw rectangle. */
export const MASK_SYMBOL_INSTANCE_SHAPE = { left: 0, top: 0, right: 80, bottom: 60 };

/** Pose of the inner mask instance inside the outer definition. */
export const MASK_SYMBOL_INSTANCE_POSE = { x: 120, y: 45, scaleX: 1.2, scaleY: 0.8, rotation: 20 };

/** Stage placement of each outer definition (separate bands inside the 550x400 stage). */
export const MASK_SYMBOL_INSTANCE_STAGE = { G: { x: 40, y: 20 }, MC: { x: 40, y: 220 } };

/**
 * Builds the symbol-internal instance mask fixture: an outer Graphic with a static Graphic mask
 * instance and an outer MovieClip with a one-frame MovieClip mask instance, each over one blue raw
 * rectangle inside the definition, placed on the stage in separate bands.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildSymbolInstanceMaskFixtureCode(pathURI) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected symbol instance mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10);
        var MASKED = ${JSON.stringify(MASK_SYMBOL_INSTANCE_MASKED_RECT)};
        var SHAPE = ${JSON.stringify(MASK_SYMBOL_INSTANCE_SHAPE)};
        var POSE = ${JSON.stringify(MASK_SYMBOL_INSTANCE_POSE)};
        var CASES = [
            { tag: "G", outer: "sym_g", inner: "g_mask_inner", stageName: "inst_g", pose: ${JSON.stringify(MASK_SYMBOL_INSTANCE_STAGE.G)} },
            { tag: "MC", outer: "sym_mc", inner: "mc_mask_inner", stageName: "inst_mc", pose: ${JSON.stringify(MASK_SYMBOL_INSTANCE_STAGE.MC)} }
        ];
        /** Leaves the open symbol timeline.
         * @returns Nothing.
         */
        function closeItem() {
            doc.exitEditMode();
        }
        /** Places one item on a stage layer with a translation pose.
         * @param stage Stage timeline.
         * @param layerName Stage layer.
         * @param itemName Library item.
         * @param pose Translation pose.
         * @returns Nothing.
         */
        function placeOn(stage, layerName, itemName, pose) {
            stage.currentLayer = timelineLayer(stage, layerName);
            stage.currentFrame = 0;
            doc.selectNone();
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, itemName)) throw new Error(itemName + " not placed");
            var element = stage.layers[timelineLayer(stage, layerName)].frames[0].elements[0];
            element.x = pose.x;
            element.y = pose.y;
        }
        /** Authors one outer definition: masked raw shape under a mask layer holding the inner item.
         * @param itemType Outer item type.
         * @param outerName Outer item name.
         * @param innerName Inner mask item name.
         * @returns Nothing.
         */
        function authorOuter(itemType, outerName, innerName) {
            var outer = openItem(itemType, outerName);
            outer.currentFrame = 0;
            outer.currentLayer = 0;
            outer.layers[0].name = "masked_shape";
            drawRect(MASKED, "#0000FF");
            outer.currentLayer = timelineLayer(outer, "masked_shape");
            outer.currentFrame = 0;
            outer.addNewLayer("mask_shape", "mask", true);
            outer.layers[timelineLayer(outer, "masked_shape")].layerType = "masked";
            outer.currentLayer = timelineLayer(outer, "mask_shape");
            outer.currentFrame = 0;
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, innerName)) throw new Error(innerName + " not placed");
            var element = outer.layers[timelineLayer(outer, "mask_shape")].frames[0].elements[0];
            element.scaleX = POSE.scaleX;
            element.scaleY = POSE.scaleY;
            element.rotation = POSE.rotation;
            element.x = POSE.x;
            element.y = POSE.y;
            closeItem();
        }
        var rows = [];
        var readFixtureRows = function () {
            var stage = doc.getTimeline();
            for (var caseIndex = 0; caseIndex < CASES.length; caseIndex++) {
                var entry = CASES[caseIndex];
                var stageElement = stage.layers[timelineLayer(stage, entry.stageName)].frames[0].elements[0];
                var outerItem = stageElement.libraryItem, outer = outerItem.timeline;
                rows.push(["stagePose", entry.tag, matrixRow(stageElement)].join(TAB));
                rows.push(["outer", entry.tag, String(outerItem.name), String(outerItem.itemType),
                    String(outer.frameCount), String(outer.layers.length)].join(TAB));
                for (var layerIndex = 0; layerIndex < outer.layers.length; layerIndex++) {
                    var layer = outer.layers[layerIndex], parent = layer.parentLayer || null;
                    var frame = layer.frames && layer.frames[0] ? layer.frames[0] : null;
                    rows.push(["outerLayer", entry.tag, layerIndex, layer.name, String(layer.layerType),
                        parent ? String(parent.name) : "", String(frame && frame.elements ? frame.elements.length : 0)].join(TAB));
                }
                var maskElement = outer.layers[timelineLayer(outer, "mask_shape")].frames[0].elements[0];
                var innerItem = maskElement.libraryItem, inner = innerItem.timeline;
                var innerElement = inner.layers[0].frames[0].elements[0];
                rows.push(["maskInstance", entry.tag, String(innerItem.name), String(innerItem.itemType),
                    String(maskElement.symbolType || innerItem.itemType), matrixRow(maskElement)].join(TAB));
                rows.push(["inner", entry.tag, String(inner.frameCount), String(inner.layers.length),
                    String(inner.layers[0].layerType), matrixRow(innerElement), solidHull(innerElement)].join(TAB));
                rows.push(["masked", entry.tag,
                    solidHull(outer.layers[timelineLayer(outer, "masked_shape")].frames[0].elements[0])].join(TAB));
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
            var inner = openItem("graphic", "g_mask_inner");
            drawRect(SHAPE, "#FF00FF");
            closeItem();
            inner = openItem("movie clip", "mc_mask_inner");
            drawRect(SHAPE, "#FF00FF");
            closeItem();
            authorOuter("graphic", "sym_g", "g_mask_inner");
            authorOuter("movie clip", "sym_mc", "mc_mask_inner");
            var stage = doc.getTimeline();
            stage.currentFrame = 0;
            stage.currentLayer = 0;
            stage.layers[0].name = "inst_g";
            placeOn(stage, "inst_g", "sym_g", CASES[0].pose);
            stage.currentLayer = timelineLayer(stage, "inst_g");
            stage.currentFrame = 0;
            stage.addNewLayer("inst_mc", "normal", true);
            stage.currentLayer = timelineLayer(stage, "inst_mc");
            stage.currentFrame = 0;
            placeOn(stage, "inst_mc", "sym_mc", CASES[1].pose);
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
 * Reads the two composed windows a symbol-internal instance mask produces from the readback.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {Record<string, { quad: PointPair[], bounds: Rect, masked: Rect, symbolQuad: PointPair[] }>} Per case.
 */
export function symbolInstanceMaskPoses(readback) {
    const rows = readbackRows(readback);
    const cases = ["G", "MC"];
    /** @type {Record<string, { quad: PointPair[], bounds: Rect, masked: Rect, symbolQuad: PointPair[] }>} */
    const result = {};
    for (const tag of cases) {
        const outer = rows("outer").find((row) => row[1] === tag);
        const instance = rows("maskInstance").find((row) => row[1] === tag);
        const inner = rows("inner").find((row) => row[1] === tag);
        const masked = rows("masked").find((row) => row[1] === tag);
        const stagePose = rows("stagePose").find((row) => row[1] === tag);
        assert.ok(
            outer && instance && inner && masked && stagePose,
            `${tag}: symbol-instance mask readback rows exist`,
        );
        const hull = rowRectAt(String(inner[6]).split(","), 0);
        const innerMatrix = poseMatrix(inner, 5);
        const instanceMatrix = poseMatrix(instance, 5);
        const stageMatrix = poseMatrix(stagePose, 2);
        const symbolQuad = stageQuad(hull, composeMatrix(instanceMatrix, innerMatrix));
        const stageQuadPoints = stageQuad(hull, composeMatrix(stageMatrix, composeMatrix(instanceMatrix, innerMatrix)));
        result[tag] = {
            quad: stageQuadPoints,
            bounds: quadRect(stageQuadPoints),
            masked: quadRect(stageQuad(rowRectAt(String(masked[2]).split(","), 0), stageMatrix)),
            symbolQuad,
        };
    }
    return result;
}

/**
 * Asserts the symbol-internal instance mask readback: outer item type/frame, the pair, one instance,
 * a one-frame one-contour inner item and the masked rectangle.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {Record<string, { quad: PointPair[], bounds: Rect, masked: Rect, symbolQuad: PointPair[] }>} Per case.
 */
export function assertSymbolInstanceMaskReadback(readback) {
    const rows = readbackRows(readback);
    for (const [tag, outerType] of [
        ["G", "graphic"],
        ["MC", "movie clip"],
    ]) {
        const outer = rows("outer").find((row) => row[1] === tag);
        assert.ok(outer, `${tag}: outer definition reads back`);
        assert.equal(outer[2], tag === "G" ? "sym_g" : "sym_mc");
        assert.equal(outer[3], outerType, `${tag}: outer item type reads back`);
        assert.equal(outer[4], "1", `${tag}: outer definition holds one frame`);
        const layers = rows("outerLayer").filter((row) => row[1] === tag);
        const maskLayer = layers.find((row) => row[3] === "mask_shape");
        const maskedLayer = layers.find((row) => row[3] === "masked_shape");
        assert.ok(maskLayer && maskedLayer, `${tag}: both layers read back`);
        assert.equal(maskLayer[4], "mask");
        assert.equal(maskedLayer[4], "masked");
        assert.equal(maskedLayer[5], "mask_shape", `${tag}: masked layer parent is the mask layer`);
        assert.equal(maskLayer[6], "1", `${tag}: mask layer holds one instance`);
        const instance = rows("maskInstance").find((row) => row[1] === tag);
        assert.ok(instance, `${tag}: mask instance reads back`);
        assert.equal(instance[4], tag === "G" ? "graphic" : "movie clip");
        const inner = rows("inner").find((row) => row[1] === tag);
        assert.ok(inner, `${tag}: inner definition reads back`);
        assert.equal(inner[2], "1", `${tag}: inner item holds one frame`);
        assert.equal(inner[3], "1", `${tag}: inner item holds one layer`);
        assert.equal(inner[4], "normal");
        const hull = rowRectAt(String(inner[6]).split(","), 0);
        assert.ok(sameRect(hull, MASK_SYMBOL_INSTANCE_SHAPE, 0.05), `${tag}: inner raw rectangle reads back`);
        const maskedRow = rows("masked").find((row) => row[1] === tag);
        assert.ok(maskedRow, `${tag}: masked rectangle reads back`);
        const masked = rowRectAt(String(maskedRow[2]).split(","), 0);
        assert.ok(sameRect(masked, MASK_SYMBOL_INSTANCE_MASKED_RECT, 0.01), `${tag}: masked rectangle reads back`);
    }
    const document = rows("document")[0];
    assert.equal(document[4], "htmlcanvas");
    return symbolInstanceMaskPoses(readback);
}

/**
 * Asserts the exported comps: each masked layer carries the symbol-local composed quad as one static
 * additive mask, and the root holds one precomp layer per outer definition.
 * @param {LottieAnimation & { assets?: { id: string, layers: LottieLayer[] }[] }} animation Exported Lottie JSON.
 * @param {Record<string, { symbolQuad: PointPair[] }>} poses Per-case composed windows.
 * @returns {void}
 */
export function assertSymbolInstanceMaskJson(animation, poses) {
    assert.equal(animation.layers.length, 2, "both outer definitions export one precomp layer");
    assert.deepEqual([...animation.layers.map((layer) => /** @type {{ refId?: string }} */ (layer).refId)].sort(), [
        "comp_sym_g",
        "comp_sym_mc",
    ]);
    for (const [tag, id] of [
        ["G", "comp_sym_g"],
        ["MC", "comp_sym_mc"],
    ]) {
        const asset = (animation.assets ?? []).find((candidate) => candidate.id === id);
        assert.ok(asset, `${tag}: shared comp exists`);
        const maskedLayer = asset.layers.find((layer) => layer.hasMask === true);
        assert.ok(maskedLayer, `${tag}: masked layer carries hasMask`);
        const masks = maskedLayer.masksProperties ?? [];
        assert.equal(masks.length, 1, `${tag}: one mask entry`);
        assert.equal(masks[0].mode, "a");
        assert.equal(masks[0].pt.a, 0, `${tag}: static mask`);
        const exported = /** @type {Path} */ (masks[0].pt.k).v;
        const expected = poses[tag].symbolQuad;
        assert.equal(exported.length, expected.length, `${tag}: vertex count matches`);
        const matched = new Set();
        for (const [index, point] of exported.entries()) {
            const match = expected.findIndex(
                (candidate, candidateIndex) =>
                    !matched.has(candidateIndex) &&
                    Math.abs(candidate[0] - point[0]) <= 1 &&
                    Math.abs(candidate[1] - point[1]) <= 1,
            );
            assert.ok(match >= 0, `${tag}: mask vertex ${index} matches the symbol-local composed quad`);
            matched.add(match);
        }
    }
}

/**
 * Builds one disposable Canvas document with an instance mask inside a Graphic and inside a
 * MovieClip definition, asserts its readback and probes, exports it, checks the comp masks, publishes
 * it and compares the published clip with lottie-web.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the symbol-instance mask case is recorded.
 */
export async function runMaskSymbolInstanceCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const symbolDir = join(maskDir, "symbol-instance");
    await Promise.all([
        mkdir(join(symbolDir, "lottie"), { recursive: true }),
        mkdir(join(symbolDir, "lottie-png"), { recursive: true }),
        mkdir(join(symbolDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(symbolDir, `${MASK_SYMBOL_INSTANCE_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildSymbolInstanceMaskFixtureCode(document.pathURI), "create symbol-instance mask fixture"),
    );
    await writeFile(join(symbolDir, "fixture-readback.tsv"), `${readback}\n`);
    const poses = assertSymbolInstanceMaskReadback(readback);
    /** @type {Record<string, ReturnType<typeof movieClipMaskProbes>>} */
    const probes = {};
    for (const tag of ["G", "MC"]) {
        probes[tag] = movieClipMaskProbes(poses[tag]);
    }
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(symbolDir, "lottie") }),
        "export_lottie symbol-instance mask",
    );
    assert.equal(
        exported.frameCount,
        MASK_SYMBOL_INSTANCE_FRAMES,
        "the symbol-instance mask fixture exports one frame",
    );
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported symbol-instance masks report no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertSymbolInstanceMaskJson(animation, poses);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas symbol-instance mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(symbolDir, `${MASK_SYMBOL_INSTANCE_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        symbolDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_SYMBOL_INSTANCE_FRAMES, frameRate: FRAME_RATE },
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
            frameCount: MASK_SYMBOL_INSTANCE_FRAMES,
        },
    );
    const publishedPng = PNG.sync.read(await readFile(capture.framePaths[0]));
    const renderedPng = PNG.sync.read(await readFile(join(symbolDir, "lottie-png", "frame-00.png")));
    for (const tag of ["G", "MC"]) {
        assertMovieClipMaskFramePng(publishedPng, `the published Canvas movie (${tag})`, probes[tag]);
        assertMovieClipMaskFramePng(renderedPng, `the lottie-web render (${tag})`, probes[tag]);
    }
    await writeFile(
        join(symbolDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                quads: Object.fromEntries(["G", "MC"].map((tag) => [tag, poses[tag].quad])),
                probes,
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(`Symbol-internal instance mask read back, exported and compared (${symbolDir}).`);
}
