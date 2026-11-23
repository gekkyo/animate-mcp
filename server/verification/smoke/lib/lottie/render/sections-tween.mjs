// Classic-tween section of the real-Animate Lottie smoke scenario (not in CI).
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createSavedAs3Document } from "../../smoke-lib.mjs";
import { runTweenComparison } from "../tween/assertions.mjs";
import { TWEEN_FIXTURES } from "../tween/fixtures.mjs";
import { FRAME_RATE, WIDTH } from "./fixtures.mjs";
import { captureAnimateFrames, requireToolSuccess, toolMessage } from "./harness.mjs";

/** Runs every selected tween fixture document and compares it with Animate.
 * @param ctx Shared scenario context.
 * @returns Resolves when all tween comparisons are recorded.
 */
export async function runTweenSection(ctx) {
    const { runJsfl, runValue, runExportLottie, logPath, tweenDir, tweenDocuments, browserMetadata, fixtureFilter } =
        ctx;
    // Classic tweens live in their own documents, split so a bulk stage read in one cannot leave the other stale.
    for (const [name, fixture] of Object.entries(TWEEN_FIXTURES)) {
        if (fixtureFilter.length > 0 && !fixtureFilter.includes(name)) {
            continue;
        }
        const fixtureDir = join(tweenDir, name);
        await Promise.all([
            mkdir(join(fixtureDir, "animate-png"), { recursive: true }),
            mkdir(join(fixtureDir, "lottie"), { recursive: true }),
        ]);
        const tweenDocument = await createSavedAs3Document(
            runJsfl,
            pathToFileURL(join(fixtureDir, "lottie-tween-smoke.fla")).href,
            "",
        );
        tweenDocuments.push(tweenDocument);
        await runTweenComparison({
            pathURI: tweenDocument.pathURI,
            tweenDir: fixtureDir,
            logPath,
            stage: { width: WIDTH, height: fixture.stageHeight, frameRate: FRAME_RATE },
            fixture,
            browserMetadata,
            runValue,
            runExportLottie,
            requireToolSuccess,
            toolMessage,
            captureAnimateFrames: (pathURI, count, directory) =>
                captureAnimateFrames(runJsfl, pathURI, count, directory),
        });
    }
}
