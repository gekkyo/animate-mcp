// @ts-check
// static mask band of the real-Animate Lottie smoke scenario (not in CI).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { createSavedHtmlCanvasDocument, whiteForeground } from "../../../smoke-lib.mjs";
import { capturePublishedFrames } from "../../movieclip/assertions-runs.mjs";
import { assertTweenDocumentUnchanged, readLottieDocumentState } from "../../tween/assertions.mjs";
import { FRAME_RATE, HEIGHT, WIDTH } from "../fixtures.mjs";
import { requireToolSuccess, shapeItems } from "../harness.mjs";
import { renderAndCompare } from "../player.mjs";
import {
    assertMaskReadback,
    compositedPixelAt,
    createStaticMaskFixture,
    MASK_RECT,
    MASKED_RECT,
    pathBounds,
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

export const MASK_DOCUMENT_NAME = "lottie-mask-smoke";

/**
 * Asserts one decoded frame clips the masked shape to the mask window after compositing its alpha
 * over white, matching compareLottieFrames. A point inside the masked shape but outside the window
 * must be white, so a blue leak fails; a transparent published-canvas background passes.
 * @param {import("pngjs").PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
 */
export function assertMaskPixelsPng(png, label) {
    const { rgb } = whiteForeground(png);
    const center = compositedPixelAt(
        rgb,
        png.width,
        (MASK_RECT.left + MASK_RECT.right) / 2,
        (MASK_RECT.top + MASK_RECT.bottom) / 2,
    );
    assert.deepEqual(center, [0, 0, 255], `${label} shows the masked fill through the mask window`);
    for (const [x, y] of [
        [MASKED_RECT.left + 10, MASKED_RECT.top + 10],
        [WIDTH - 10, HEIGHT - 10],
    ]) {
        assert.deepEqual(
            compositedPixelAt(rgb, png.width, x, y),
            [255, 255, 255],
            `${label} clips the masked shape at ${x},${y}`,
        );
    }
}

/**
 * Reads and asserts one captured frame.
 * @param {string} imagePath Captured PNG path.
 * @param {string} label Capture label used in failures.
 * @returns {Promise<void>} Resolves when every probe pixel matches.
 */
export async function assertMaskPixels(imagePath, label) {
    assertMaskPixelsPng(PNG.sync.read(await readFile(imagePath)), label);
}

/**
 * Runs the static stage mask band: builds the fixture, asserts its readback and exported
 * `masksProperties`, publishes it, and compares the published Canvas clip with lottie-web while
 * also checking that the export left the original document untouched.
 * @param {MaskContext} ctx Shared scenario context.
 * @returns {Promise<{ summary: object, message: string }>} Summary data for the entry to write after
 *     every band and the restore.
 */
export async function runStaticMaskCase(ctx) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, outputDir, logPath } = ctx;
    const maskDir = join(outputDir, "mask");
    await Promise.all([
        mkdir(join(maskDir, "lottie"), { recursive: true }),
        mkdir(join(maskDir, "lottie-png"), { recursive: true }),
        mkdir(join(maskDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(maskDir, `${MASK_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = await createStaticMaskFixture(runValue, document.pathURI);
    await writeFile(join(maskDir, "fixture-readback.tsv"), `${readback}\n`);
    assertMaskReadback(readback);

    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(maskDir, "lottie") }),
        "export_lottie static stage mask",
    );
    assert.equal(exported.frameCount, 1, "the static mask fixture exports one frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported static mask reports no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assert.equal(animation.layers.length, 1, "the mask layer emits no drawable layer");
    const shapeLayer = animation.layers[0];
    assert.equal(shapeLayer.hasMask, true, "the masked layer carries hasMask");
    assert.equal(shapeLayer.masksProperties?.length, 1, "the masked layer carries one mask");
    const property = shapeLayer.masksProperties[0];
    assert.equal(property.inv, false, "the mask is not inverted");
    assert.equal(property.mode, "a", "the mask is an additive mask");
    assert.equal(property.pt.a, 0, "the static mask writes one path value");
    assert.equal(property.pt.k.c, true, "the mask contour is closed");
    assert.equal(property.o.k, 100, "the mask opacity is 100");
    assert.equal(property.x.k, 0, "the mask expansion is 0");
    assert.ok(sameRect(pathBounds(property.pt.k), MASK_RECT, 1), "the mask path matches the authored window");
    const content = /** @type {ShapeItem[]} */ (shapeItems(shapeLayer)).find(({ ty }) => ty === "sh");
    assert.ok(content, "the masked layer keeps its contour");
    const contentPath = content.ks.a === 0 ? content.ks.k : content.ks.k[0].s[0];
    assert.ok(sameRect(pathBounds(contentPath), MASKED_RECT, 1), "the masked contour matches its authored rectangle");

    // The export must leave the disposable source exactly as it was, including its selection state.
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);

    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(maskDir, `${MASK_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        maskDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: 1, frameRate: FRAME_RATE },
    );
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: maskDir,
            renderedDir: join(maskDir, "lottie-png"),
            differenceDir: join(maskDir, "difference-png"),
            logPath,
            frameCount: 1,
        },
    );
    await assertMaskPixels(capture.framePaths[0], "the published Canvas movie");
    await assertMaskPixels(join(maskDir, "lottie-png", "frame-00.png"), "the lottie-web render");
    return {
        summary: {
            status: "pass",
            readback,
            animationPath,
            publishedHtml: htmlPath,
            mask: { inv: property.inv, mode: property.mode, bounds: pathBounds(property.pt.k) },
            maskedBounds: pathBounds(contentPath),
            frames: renderResult.frames,
        },
        message: `Static stage mask read back, exported and compared from the published Canvas capture (${maskDir}).`,
    };
}
