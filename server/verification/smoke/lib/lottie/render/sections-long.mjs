// Long-timeline section of the real-Animate Lottie smoke scenario (not in CI): a symbol and an export
// range over the old 240-frame cap (ADR 0009). Not gated: JSON size against the flattened equivalent.
import assert from "node:assert/strict";
import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { compareLottieFrames, createSavedAs3Document } from "../../smoke-lib.mjs";
import {
    assertFlattenedSymbolExport,
    assertLongRangeExport,
    assertLongSymbolExport,
    LONG_FRAME_COUNT,
    RANGE_END_FRAME,
    RANGE_SAMPLE_FRAMES,
    RANGE_START_FRAME,
    RANGE_TIMELINE_FRAMES,
    SYMBOL_SAMPLE_FRAMES,
} from "../long/assertions.mjs";
import { createLongRangeFixture, createLongSymbolFixture, shearLongSymbolInstance } from "../long/fixtures-long.mjs";
import { captureAnimateFrames, requireToolSuccess } from "./harness.mjs";
import { renderLottieFrame, withLottiePlayer } from "./player.mjs";

/** Compares sampled frames of an export with Animate's authoring PNGs.
 * @param ctx Shared scenario context.
 * @param pathURI Exact disposable document URI.
 * @param animation Parsed Lottie JSON.
 * @param frames Zero-based document frames to compare.
 * @param offset Zero-based document frame that is Lottie frame 0.
 * @param directory Evidence directory.
 * @returns Per-frame comparison records.
 */
async function compareSampledFrames(ctx, pathURI, animation, frames, offset, directory) {
    const { runJsfl, browserMetadata, logPath } = ctx;
    const animatePaths = new Map();
    for (const frame of frames) {
        const captureDir = join(directory, "animate-png", `f${frame}`);
        await mkdir(captureDir, { recursive: true });
        animatePaths.set(frame, (await captureAnimateFrames(runJsfl, pathURI, 1, captureDir, frame))[0]);
    }
    await Promise.all([
        mkdir(join(directory, "lottie-png"), { recursive: true }),
        mkdir(join(directory, "difference-png"), { recursive: true }),
    ]);
    return withLottiePlayer(animation, browserMetadata.playerBytes, browserMetadata.browserPath, async (page) => {
        const records = [];
        for (const frame of frames) {
            const rendered = await renderLottieFrame(page, frame - offset);
            const name = `frame-${frame}.png`;
            await writeFile(join(directory, "lottie-png", name), PNG.sync.write(rendered));
            const expected = PNG.sync.read(await readFile(animatePaths.get(frame)));
            const comparison = compareLottieFrames(expected, rendered);
            await writeFile(join(directory, "difference-png", name), PNG.sync.write(comparison.difference));
            const record = {
                frame,
                animatePng: animatePaths.get(frame),
                metrics: comparison.metrics,
                errors: comparison.errors,
            };
            records.push(record);
            await appendFile(logPath, `${JSON.stringify({ event: "long-frame-comparison", ...record })}\n`);
            assert.deepEqual(comparison.errors, [], `long frame ${frame} differs between Animate and lottie-web`);
        }
        return records;
    });
}

/** Reads a file's size in bytes.
 * @param path File path.
 * @returns Byte size.
 */
async function fileBytes(path) {
    return (await stat(path)).size;
}

/** Runs the long-symbol and long-range comparisons.
 * @param ctx Shared scenario context.
 * @returns Resolves when both comparisons and the size record are written.
 */
export async function runLongSection(ctx) {
    const { runJsfl, runValue, runExportLottie, outputDir, longDocuments } = ctx;
    const longDir = join(outputDir, "long");

    // (a) A 300-frame symbol is one Instance row over one shared definition.
    const symbolDir = join(longDir, "symbol");
    await mkdir(join(symbolDir, "lottie"), { recursive: true });
    const symbolDocument = await createSavedAs3Document(
        runJsfl,
        pathToFileURL(join(symbolDir, "lottie-long-symbol.fla")).href,
        "",
    );
    longDocuments.push(symbolDocument);
    const stage = await createLongSymbolFixture(runValue, symbolDocument.pathURI);
    await writeFile(join(symbolDir, "stage-readback.json"), `${JSON.stringify(stage, null, 2)}\n`);
    const symbolExport = requireToolSuccess(
        await runExportLottie({ outputDir: join(symbolDir, "lottie") }),
        "export_lottie long symbol via execute_write",
    );
    const symbolAnimation = JSON.parse(await readFile(symbolExport.path, "utf8"));
    assertLongSymbolExport(symbolExport, symbolAnimation);
    const symbolBytes = await fileBytes(symbolExport.path);
    const symbolFrames = await compareSampledFrames(
        ctx,
        symbolDocument.pathURI,
        symbolAnimation,
        SYMBOL_SAMPLE_FRAMES,
        0,
        symbolDir,
    );

    // The same content forced to flatten by a shear: an approximate flatten-equivalent size (not the
    // pre-ADR-0009 output, which cannot be re-run). Recorded, not gated.
    const flatDir = join(longDir, "symbol-flattened");
    await mkdir(join(flatDir, "lottie"), { recursive: true });
    await shearLongSymbolInstance(runValue, symbolDocument.pathURI);
    const flatExport = requireToolSuccess(
        await runExportLottie({ outputDir: join(flatDir, "lottie") }),
        "export_lottie sheared (flattened) long symbol via execute_write",
    );
    const flatAnimation = JSON.parse(await readFile(flatExport.path, "utf8"));
    assertFlattenedSymbolExport(flatExport, flatAnimation);
    const flatBytes = await fileBytes(flatExport.path);
    const sizeRecord = {
        frameCount: LONG_FRAME_COUNT,
        instanceRowBytes: symbolBytes,
        flattenedShearBytes: flatBytes,
        ratio: symbolBytes / flatBytes,
        note: "The flattened arm shears the instance (skewX 20) to avoid an Instance row; it approximates the pre-ADR-0009 flatten, which cannot be re-run.",
        flattenedDiagnostics: flatExport.diagnostics,
    };
    await writeFile(join(longDir, "size.json"), `${JSON.stringify(sizeRecord, null, 2)}\n`);
    console.log(
        `Long symbol (${LONG_FRAME_COUNT} frames): ${symbolBytes} B Instance row against ${flatBytes} B flattened (${Math.round(sizeRecord.ratio * 100)}%).`,
    );

    // (b) A 300-frame explicit range that starts after frame 1, and a 320-frame whole timeline.
    const rangeDir = join(longDir, "range");
    await mkdir(join(rangeDir, "lottie"), { recursive: true });
    const rangeDocument = await createSavedAs3Document(
        runJsfl,
        pathToFileURL(join(rangeDir, "lottie-long-range.fla")).href,
        "",
    );
    longDocuments.push(rangeDocument);
    await createLongRangeFixture(runValue, rangeDocument.pathURI);
    const rangeExport = requireToolSuccess(
        await runExportLottie({
            outputDir: join(rangeDir, "lottie"),
            startFrame: RANGE_START_FRAME,
            endFrame: RANGE_END_FRAME,
        }),
        "export_lottie long range via execute_write",
    );
    const rangeAnimation = JSON.parse(await readFile(rangeExport.path, "utf8"));
    assertLongRangeExport(rangeExport, rangeAnimation, LONG_FRAME_COUNT);
    const rangeFrames = await compareSampledFrames(
        ctx,
        rangeDocument.pathURI,
        rangeAnimation,
        RANGE_SAMPLE_FRAMES,
        RANGE_START_FRAME - 1,
        rangeDir,
    );
    const wholeExport = requireToolSuccess(
        await runExportLottie({ outputDir: join(rangeDir, "whole") }),
        "export_lottie whole long timeline via execute_write",
    );
    const wholeAnimation = JSON.parse(await readFile(wholeExport.path, "utf8"));
    assertLongRangeExport(wholeExport, wholeAnimation, RANGE_TIMELINE_FRAMES);
    await writeFile(
        join(longDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                size: sizeRecord,
                rangeBytes: await fileBytes(rangeExport.path),
                wholeTimelineBytes: await fileBytes(wholeExport.path),
                symbolFrames,
                rangeFrames,
            },
            null,
            2,
        )}\n`,
    );
    console.log(`Long symbol and ${LONG_FRAME_COUNT}-frame range compared at sampled frames (${longDir}).`);
}
