// Real-Animate smoke test (not in CI). Read docs/animate-quirks.md and docs/SMOKE_TESTS.md first; run via `npm run smoke:live` (lint + VM tests + replay gate). Raw: `npm run build && LOTTIE_WEB_PATH=/path/to/lottie.min.js LOTTIE_BROWSER_PATH=/path/to/chrome node server/verification/smoke/scenarios/smoke-lottie-render.mjs`.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isAnimateRunning } from "../../../dist/runtime/animate-launcher.js";
import { registerRunJsfl } from "../../../dist/tools/core/run-jsfl.js";
import { registerExportLottie } from "../../../dist/tools/lottie/export-lottie.js";
import { registerPublish } from "../../../dist/tools/output/publish.js";
import { FRAME_COUNT } from "../lib/lottie/render/fixtures.mjs";
import { checkRenderPrerequisites, loggedCall, pingAnimate, runValue } from "../lib/lottie/render/harness.mjs";
import { PLAYER_VERSION } from "../lib/lottie/render/player.mjs";
import { runLongSection } from "../lib/lottie/render/sections-long.mjs";
import { runMaskSection } from "../lib/lottie/render/sections-mask.mjs";
import { runMovieClipSection } from "../lib/lottie/render/sections-movieclip.mjs";
import { runLaterRangeSection, runRenderSection, runStrokeSection } from "../lib/lottie/render/sections-render.mjs";
import { runTweenSection } from "../lib/lottie/render/sections-tween.mjs";
import { TWEEN_FIXTURES } from "../lib/lottie/tween/fixtures.mjs";
import { closeDocumentByPath, toolHandler } from "../lib/smoke-lib.mjs";

const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));
const BUNDLED_PLAYER = fileURLToPath(new URL("../../assets/lottie.min.js", import.meta.url));
const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
// Optional fixture subset for a focused re-probe: LOTTIE_FIXTURES=group-holds,hold-size.
const fixtureFilter = (process.env.LOTTIE_FIXTURES ?? "").split(",").filter(Boolean);
for (const name of fixtureFilter) {
    assert.ok(name in TWEEN_FIXTURES, `unknown LOTTIE_FIXTURES entry: ${name}`);
}
const outputDir = join(REPOSITORY, "verification-runs", `lottie-render-${runId}`);
const animatePngDir = join(outputDir, "animate-png");
const lottieDir = join(outputDir, "lottie");
const renderedDir = join(outputDir, "lottie-png");
const differenceDir = join(outputDir, "difference-png");
const logPath = join(outputDir, "smoke.log");
const callsPath = join(outputDir, "mcp-calls.jsonl");
const tweenDir = join(outputDir, "tween");

await mkdir(join(REPOSITORY, "verification-runs"), { recursive: true });
await mkdir(outputDir);
await Promise.all([mkdir(animatePngDir), mkdir(lottieDir), mkdir(renderedDir), mkdir(differenceDir)]);
await writeFile(logPath, "");
await writeFile(callsPath, "");

/**
 * Shared state and paths handed to each smoke section.
 * @type {{
 *   document: object | undefined,
 *   tweenDocuments: object[],
 *   movieClipDocuments: object[],
 *   maskDocuments: object[],
 *   longDocuments: object[],
 *   browserMetadata: object | undefined,
 *   renderResult: object | undefined,
 *   runJsfl: Function | undefined,
 *   runValue: Function | undefined,
 *   runExportLottie: Function | undefined,
 *   publishDocument: Function | undefined,
 *   outputDir: string,
 *   animatePngDir: string,
 *   lottieDir: string,
 *   renderedDir: string,
 *   differenceDir: string,
 *   logPath: string,
 *   tweenDir: string,
 *   fixtureFilter: string[],
 * }}
 */
const ctx = {
    document: undefined,
    tweenDocuments: [],
    movieClipDocuments: [],
    maskDocuments: [],
    longDocuments: [],
    browserMetadata: undefined,
    renderResult: undefined,
    runJsfl: undefined,
    runValue: undefined,
    runExportLottie: undefined,
    publishDocument: undefined,
    outputDir,
    animatePngDir,
    lottieDir,
    renderedDir,
    differenceDir,
    logPath,
    tweenDir,
    fixtureFilter,
};

let failure;
let cleanupError;
try {
    ctx.browserMetadata = await checkRenderPrerequisites(BUNDLED_PLAYER);
    assert.equal(await isAnimateRunning(), true, "Animate must already be running; refusing to launch it");

    const rawRunJsfl = toolHandler(registerRunJsfl);
    /**
     * Routes run_jsfl calls through the live MCP client and records their evidence.
     * @param args run_jsfl arguments.
     * @returns MCP run_jsfl response.
     */
    ctx.runJsfl = (args) => loggedCall("run_jsfl", args, () => rawRunJsfl(args), callsPath);
    /**
     * Runs fixture JSFL through the live MCP client, with evidence logging.
     * @param code JSFL source.
     * @param operation Operation description.
     * @returns JSFL primitive result.
     */
    ctx.runValue = (code, operation) => runValue(ctx.runJsfl, code, operation);
    assert.equal(
        await pingAnimate(ctx.runJsfl),
        true,
        "Animate is running but run_jsfl is unreachable; refusing to create the smoke fixture",
    );
    const exportLottie = toolHandler(registerExportLottie);
    /**
     * Dispatches export_lottie through the live execute_write entrance and records the response.
     * @param args export_lottie arguments.
     * @returns MCP execute_write response.
     */
    ctx.runExportLottie = (args) => loggedCall("export_lottie", args, () => exportLottie(args), callsPath);
    /**
     * Dispatches publish through the live entrance and records the response.
     * @param args publish arguments.
     * @returns MCP publish response.
     */
    ctx.publishDocument = (args) => loggedCall("publish", args, () => toolHandler(registerPublish)(args), callsPath);

    await runRenderSection(ctx);
    await runMaskSection(ctx);
    await runLaterRangeSection(ctx);
    await runStrokeSection(ctx);
    await runTweenSection(ctx);
    await runMovieClipSection(ctx);
    await runLongSection(ctx);
} catch (error) {
    failure = error;
    if (Array.isArray(error?.frames)) {
        ctx.renderResult = { frames: error.frames, playerVersion: error.playerVersion };
    }
    console.error(`Lottie render smoke failed: ${error?.stack ?? error}`);
} finally {
    for (const owned of [
        ...ctx.tweenDocuments,
        ...ctx.movieClipDocuments,
        ...ctx.maskDocuments,
        ...ctx.longDocuments,
        ctx.document,
    ]) {
        if (owned) {
            try {
                await closeDocumentByPath(ctx.runJsfl ?? toolHandler(registerRunJsfl), owned.pathURI);
            } catch (error) {
                cleanupError ??= error;
                console.error(
                    `Disposable document cleanup failed for exact path ${owned.pathURI}: ${error?.stack ?? error}`,
                );
            }
        }
    }
    const summary = {
        status: failure || cleanupError ? "fail" : "pass",
        outputDir,
        documentPathURI: ctx.document?.pathURI ?? null,
        tweenDocumentPathURIs: ctx.tweenDocuments.map(({ pathURI }) => pathURI),
        movieClipDocumentPathURIs: ctx.movieClipDocuments.map(({ pathURI }) => pathURI),
        maskDocumentPathURIs: ctx.maskDocuments.map(({ pathURI }) => pathURI),
        longDocumentPathURIs: ctx.longDocuments.map(({ pathURI }) => pathURI),
        player: ctx.browserMetadata
            ? { version: PLAYER_VERSION, sha256: ctx.browserMetadata.sha256, path: ctx.browserMetadata.playerPath }
            : null,
        browserPath: ctx.browserMetadata?.browserPath ?? process.env.LOTTIE_BROWSER_PATH ?? null,
        // A filtered run is a dev-only partial probe, not full live evidence.
        tweenFixtureFilter: fixtureFilter.length > 0 ? fixtureFilter : null,
        frameCount: ctx.renderResult?.frames.length ?? 0,
        frames: ctx.renderResult?.frames ?? [],
        error: failure ? String(failure?.stack ?? failure) : null,
        cleanupError: cleanupError ? String(cleanupError?.stack ?? cleanupError) : null,
    };
    await writeFile(join(outputDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
}

if (failure || cleanupError) {
    if (failure?.code === "ANIMATE_UNRESPONSIVE") {
        // The unanswered Run keeps the MCP transport alive; the evidence is written, so stop now.
        console.error(`Lottie render smoke failed; evidence: ${outputDir}\n${failure.message}`);
        process.exit(1);
    }
    throw new AggregateError(
        [failure, cleanupError].filter(Boolean),
        `Lottie render smoke failed; evidence: ${outputDir}`,
    );
}
console.log(`Lottie render smoke passed; ${FRAME_COUNT} frames compared. Evidence: ${outputDir}`);
