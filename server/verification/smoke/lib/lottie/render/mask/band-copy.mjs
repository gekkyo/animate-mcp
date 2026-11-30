// @ts-check
// copy mask band of the real-Animate Lottie smoke scenario (not in CI).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createSavedHtmlCanvasDocument } from "../../../smoke-lib.mjs";
import { assertTweenDocumentUnchanged, readLottieDocumentState } from "../../tween/assertions.mjs";
import { requireToolSuccess, shapeItems } from "../harness.mjs";
import { assertMaskReadback, createStaticMaskFixture, pathBounds, readbackRows, saveMaskDocument } from "./shared.mjs";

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

/**
 * Reads the stage bounds from one tween-frame row:
 * tag, layer, frame, x, y, matrix a/b/c/d/tx/ty, then stage left/top/right/bottom.
 * @param {string[]} row Tagged tween-frame row.
 * @returns {Rect} Rectangle with numeric edges.
 */
export function tweenFrameRect(row) {
    return { left: Number(row[11]), top: Number(row[12]), right: Number(row[13]), bottom: Number(row[14]) };
}

/**
 * Compares the exported tween movement with the fixture readback in the same stage coordinates.
 * @param {Rect} readback0 Fixture bounds at frame 0.
 * @param {Rect} readback1 Fixture bounds at frame 1.
 * @param {Rect} exported0 Exported path bounds at frame 0.
 * @param {Rect} exported1 Exported path bounds at frame 1.
 * @param {number} [tolerance] Allowed absolute difference in pixels.
 */
export function assertTweenMovementMatchesReadback(readback0, readback1, exported0, exported1, tolerance = 0.5) {
    const readbackDx = readback1.left - readback0.left;
    const readbackDy = readback1.top - readback0.top;
    const exportedDx = exported1.left - exported0.left;
    const exportedDy = exported1.top - exported0.top;
    assert.ok(Math.abs(readbackDx) + Math.abs(readbackDy) > tolerance, "the fixture tween really moves");
    assert.ok(
        Math.abs(exportedDx - readbackDx) <= tolerance,
        `exported tween x delta ${exportedDx} matches fixture readback ${readbackDx}`,
    );
    assert.ok(
        Math.abs(exportedDy - readbackDy) <= tolerance,
        `exported tween y delta ${exportedDy} matches fixture readback ${readbackDy}`,
    );
    assert.ok(
        Math.abs(exported1.right - exported1.left - (readback1.right - readback1.left)) <= tolerance,
        "exported tween width matches the fixture readback",
    );
    // Absolute bounds catch a constant offset that leaves both deltas intact.
    for (const [frame, actual, expected] of /** @type {Array<[number, Rect, Rect]>} */ ([
        [0, exported0, readback0],
        [1, exported1, readback1],
    ])) {
        for (const edge of /** @type {Array<keyof Rect>} */ (["left", "top", "right", "bottom"])) {
            assert.ok(
                Math.abs(actual[edge] - expected[edge]) <= tolerance,
                `exported tween frame ${frame} ${edge} ${actual[edge]} matches fixture readback ${expected[edge]}`,
            );
        }
    }
}

/**
 * Builds a second disposable Canvas document with the same mask pair plus a Classic tween
 * authored with `timeline.createMotionTween` above it. Animate reports that span's
 * `frame.tweenType` as "motion"; the exporter diagnoses it as `tween-baked/classic`. The tween
 * makes export_lottie take the disposable copy; this asserts the pair survives that copy.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the copy-path case is recorded.
 */
export async function runMaskCopyCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie } = ctx;
    const copyDir = join(maskDir, "copy");
    await mkdir(join(copyDir, "lottie"), { recursive: true });
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(copyDir, "lottie-mask-copy-smoke.fla")).href,
    );
    ctx.maskDocuments.push(document);
    const readback = await createStaticMaskFixture(runValue, document.pathURI, true);
    await writeFile(join(copyDir, "fixture-readback.tsv"), `${readback}\n`);
    assertMaskReadback(readback, 2);
    assert.equal(
        readbackRows(readback)("classic-tween")[0]?.[2],
        "motion",
        "the fixture's Classic tween (createMotionTween) reports frame.tweenType motion",
    );
    const tweenFrameRows = readbackRows(readback)("tween-frame");
    const tween0 = tweenFrameRows.find((row) => row[2] === "0");
    const tween1 = tweenFrameRows.find((row) => row[2] === "1");
    assert.ok(tween0 && tween1, "the Classic tween layer has readback for both frames");
    const readbackTween0 = tweenFrameRect(tween0);
    const readbackTween1 = tweenFrameRect(tween1);
    assert.ok(
        Math.abs(readbackTween1.left - readbackTween0.left) > 0.5 ||
            Math.abs(readbackTween1.top - readbackTween0.top) > 0.5,
        "the fixture Classic tween moves before export",
    );
    const frameRows = readbackRows(readback)("frame");
    for (const name of ["mask_layer", "masked_layer"]) {
        const frame0 = frameRows.find((row) => row[1] === name && row[2] === "0");
        const frame1 = frameRows.find((row) => row[1] === name && row[2] === "1");
        assert.ok(frame0 && frame1, `${name} has readback for both exported frames`);
        assert.equal(frame0[3], "none", `${name} frame 0 is static`);
        assert.equal(frame1[3], "none", `${name} frame 1 is static (no tweenType)`);
        assert.deepEqual(
            frame1.slice(4),
            frame0.slice(4),
            `${name} frame 1 matches frame 0 (elements/bounds/edges/fill)`,
        );
    }
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(copyDir, "lottie") }),
        "export_lottie static mask through the disposable copy",
    );
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the mask pair survives the copy without a mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "tween"),
        `the copy fixture's tween exports rather than being omitted: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animation = /** @type {LottieAnimation} */ (JSON.parse(await readFile(exported.path, "utf8")));
    const maskedLayers = animation.layers.filter((layer) => layer.hasMask === true);
    assert.equal(maskedLayers.length, 1, "the masked layer keeps hasMask through the copy");
    assert.equal(maskedLayers[0].masksProperties?.length, 1, "the masked layer keeps one mask through the copy");
    assert.ok(animation.layers.length >= 2, "the Classic tween layer exports alongside the masked layer");
    // The tween conversion/movement proves the copy path ran; the mask is still present on its layer.
    const movingLayer = animation.layers.find((layer) => {
        const contour = /** @type {ShapeItem[]} */ (shapeItems(layer)).find((item) => item.ty === "sh");
        if (!contour || contour.ks.a !== 1) {
            return false;
        }
        const keys = contour.ks.k;
        return keys.length > 1 && Math.abs(keys[keys.length - 1].s[0].v[0][0] - keys[0].s[0].v[0][0]) > 0.5;
    });
    assert.ok(movingLayer, "the Classic tween layer exports a moving contour through the copy");
    const movingContour = /** @type {ShapeItem[]} */ (shapeItems(movingLayer)).find((item) => item.ty === "sh");
    assert.ok(movingContour, "the moving Classic tween layer keeps its contour");
    const movingKeys = /** @type {PathKey[]} */ (movingContour.ks.k);
    assertTweenMovementMatchesReadback(
        readbackTween0,
        readbackTween1,
        pathBounds(movingKeys[0].s[0]),
        pathBounds(movingKeys[movingKeys.length - 1].s[0]),
    );
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    await writeFile(
        join(copyDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath: exported.path,
                layers: animation.layers.length,
                maskedLayers: maskedLayers.length,
                tweenMovement: {
                    readback: [readbackTween0, readbackTween1],
                    exported: [pathBounds(movingKeys[0].s[0]), pathBounds(movingKeys[movingKeys.length - 1].s[0])],
                },
                parentReadback: {
                    originalParentName: readbackRows(readback)("layer").find((row) => row[2] === "masked_layer")?.[4],
                    objectIdentity: "not measured (readback exposes the parent name only)",
                    copyParent: "unmeasured (internal disposable copy is not readable after export)",
                },
            },
            null,
            2,
        )}\n`,
    );
}
