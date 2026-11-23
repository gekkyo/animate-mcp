// MovieClip section of the real-Animate Lottie smoke scenario (not in CI).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createSavedAs3Document, createSavedHtmlCanvasDocument } from "../../smoke-lib.mjs";
import {
    movieClipSummary,
    runMovieClipComparison,
    runMovieClipEdgeComparison,
    runMovieClipSwitchComparison,
    runMovieClipTweenSizeComparison,
} from "../movieclip/assertions.mjs";
import { requireToolSuccess } from "./harness.mjs";
import { renderAndCompare } from "./player.mjs";

/** Runs the MovieClip, tween-size, edges and behavior-switch comparisons.
 * @param ctx Shared scenario context.
 * @returns Resolves when every MovieClip comparison is recorded.
 */
export async function runMovieClipSection(ctx) {
    const {
        runJsfl,
        runValue,
        runExportLottie,
        publishDocument,
        browserMetadata,
        outputDir,
        logPath,
        movieClipDocuments,
    } = ctx;
    // A published Canvas movie is the only reference that shows MovieClip runtime playback;
    // Animate's authoring preview shows a MovieClip's first inner frame only.
    const movieClipDir = join(outputDir, "movieclip");
    await Promise.all([
        mkdir(join(movieClipDir, "lottie-png"), { recursive: true }),
        mkdir(join(movieClipDir, "difference-png"), { recursive: true }),
    ]);
    const movieClipDocument = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(movieClipDir, "lottie-movieclip-smoke.fla")).href,
    );
    movieClipDocuments.push(movieClipDocument);
    const movieClipResult = await runMovieClipComparison({
        document: movieClipDocument,
        outputDir: movieClipDir,
        browserMetadata,
        runValue,
        runExportLottie,
        requireToolSuccess,
        publishDocument,
        renderAndCompare,
        logPath,
    });
    await writeFile(
        join(movieClipDir, "summary.json"),
        `${JSON.stringify(
            {
                publishedHtml: movieClipResult.htmlPath,
                animationPath: movieClipResult.animationPath,
                publishedFrames: movieClipResult.published,
                ...movieClipSummary(JSON.parse(await readFile(movieClipResult.animationPath, "utf8"))),
                frames: movieClipResult.frames,
                tweenBands: movieClipResult.tweenBands,
                subRange: movieClipResult.subRange,
                keyframeRange: movieClipResult.keyframeRange,
            },
            null,
            2,
        )}\n`,
    );
    console.log(`MovieClip runtime playback compared from the published Canvas capture (${movieClipDir}).`);

    // Size only (not gated): the MovieClip row against the same span baked by an unsupported rotation mode.
    const sizeDir = join(movieClipDir, "tween-size");
    await mkdir(sizeDir, { recursive: true });
    const sizeDocument = await createSavedAs3Document(
        runJsfl,
        pathToFileURL(join(sizeDir, "lottie-movieclip-tween-size.fla")).href,
        "",
    );
    movieClipDocuments.push(sizeDocument);
    const tweenSize = await runMovieClipTweenSizeComparison({
        document: sizeDocument,
        outputDir: sizeDir,
        runValue,
        runExportLottie,
        requireToolSuccess,
    });
    console.log(
        `MovieClip tween size: ${tweenSize.rowBytes} B row against ${tweenSize.bakedBytes} B baked (${Math.round(tweenSize.ratio * 100)}%).`,
    );

    // Every edges case is asserted to match the published capture, including the hoisted nested clips.
    const edgeDir = join(movieClipDir, "edges");
    await mkdir(join(edgeDir, "lottie-png"), { recursive: true });
    const edgeDocument = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(edgeDir, "lottie-movieclip-edges.fla")).href,
    );
    movieClipDocuments.push(edgeDocument);
    const edgeResult = await runMovieClipEdgeComparison({
        document: edgeDocument,
        outputDir: edgeDir,
        browserMetadata,
        runValue,
        runExportLottie,
        requireToolSuccess,
        publishDocument,
        logPath,
    });
    await writeFile(
        join(edgeDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                publishedHtml: edgeResult.htmlPath,
                readback: edgeResult.readback,
                origin: edgeResult.origin,
                bands: edgeResult.bands,
                midAppearance: edgeResult.midAppearance,
                swapProbe: edgeResult.swapProbe,
            },
            null,
            2,
        )}\n`,
    );
    console.log(`MovieClip edges compared against the published capture (${edgeDir}).`);

    // A Graphic -> MovieClip behavior switch at a tween keyframe: one Canvas document whose export
    // starts at the switch frame, so a Graphic prefix outside the range can be counted or not.
    const switchDir = join(movieClipDir, "switch");
    await mkdir(join(switchDir, "lottie-png"), { recursive: true });
    const switchDocument = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(switchDir, "lottie-movieclip-switch.fla")).href,
    );
    movieClipDocuments.push(switchDocument);
    const switchResult = await runMovieClipSwitchComparison({
        document: switchDocument,
        outputDir: switchDir,
        browserMetadata,
        runValue,
        runExportLottie,
        requireToolSuccess,
        publishDocument,
        renderAndCompare,
        logPath,
    });
    await writeFile(
        join(switchDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                publishedHtml: switchResult.htmlPath,
                readback: switchResult.readback,
                symbolTypeWrite: switchResult.symbolTypeWrite,
                publishedInnerAtSwitch: switchResult.publishedInnerAtSwitch,
                singleProbe: switchResult.singleProbe,
                bands: switchResult.bands,
            },
            null,
            2,
        )}\n`,
    );
    console.log(`MovieClip behavior switch compared against the published capture (${switchDir}).`);
}
