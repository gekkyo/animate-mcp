// Real-Animate smoke test (not in CI): `npm run build && LOTTIE_WEB_PATH=/path/to/lottie.min.js LOTTIE_BROWSER_PATH=/path/to/chrome node server/verification/smoke/scenarios/smoke-lottie-render.mjs`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";
import { isAnimateRunning } from "../../../dist/runtime/animate-launcher.js";
import { registerRunJsfl } from "../../../dist/tools/core/run-jsfl.js";
import { registerExportLottie } from "../../../dist/tools/timeline/export-lottie.js";
import { closeDocumentByPath, compareLottieFrames, createSavedAs3Document, toolHandler } from "../lib/smoke-lib.mjs";

const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));
const PLAYER_VERSION = "5.13.0";
const PLAYER_SHA256 = "64a21a840108667f30910048380a448504ae4b83839f404869674de8adf054f7";
const FRAME_COUNT = 12;
const WIDTH = 550;
const HEIGHT = 400;
const FRAME_RATE = 24;
const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
const outputDir = join(REPOSITORY, "verification-runs", `lottie-render-${runId}`);
const animatePngDir = join(outputDir, "animate-png");
const lottieDir = join(outputDir, "lottie");
const renderedDir = join(outputDir, "lottie-png");
const differenceDir = join(outputDir, "difference-png");
const logPath = join(outputDir, "smoke.log");
const callsPath = join(outputDir, "mcp-calls.jsonl");

/** Returns the text of the first tool response item.
 * @param result Tool response.
 * @returns Error text or an empty string.
 */
function toolMessage(result) {
    return result?.content?.find((item) => item?.type === "text")?.text ?? "";
}

/** Records a tool invocation and its result, including failures.
 * @param name Registered tool name.
 * @param args Tool arguments.
 * @param invoke Tool invocation.
 * @returns Tool result.
 */
async function loggedCall(name, args, invoke) {
    const record = {
        at: new Date().toISOString(),
        entrance: name === "export_lottie" ? "execute_write" : "run_jsfl",
        tool: name,
        args,
    };
    try {
        const result = await invoke();
        record.result = result;
        await appendFile(callsPath, `${JSON.stringify(record)}\n`);
        return result;
    } catch (error) {
        record.error = String(error?.stack ?? error);
        await appendFile(callsPath, `${JSON.stringify(record)}\n`);
        throw error;
    }
}

/** Calls a tool and throws when MCP reports an error.
 * @param result MCP tool result.
 * @param operation Description for assertion failures.
 * @returns Structured tool result.
 */
function requireToolSuccess(result, operation) {
    assert.equal(result?.isError, undefined, `${operation}: ${toolMessage(result)}`);
    assert.ok(result?.structuredContent, `${operation} returned no structured content`);
    return result.structuredContent;
}

/** Runs JSFL through the smoke client's run_jsfl tool.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param code JSFL source.
 * @param operation Operation description.
 * @returns JSFL primitive result.
 */
async function runValue(runJsfl, code, operation) {
    const result = requireToolSuccess(await runJsfl({ code }), operation);
    return result.result;
}

/** Confirms local player/browser prerequisites without downloading anything.
 * @returns Player source bytes, checksum, and executable browser path.
 */
async function checkRenderPrerequisites() {
    const playerPath = process.env.LOTTIE_WEB_PATH;
    const browserPath = process.env.LOTTIE_BROWSER_PATH;
    if (!playerPath || !browserPath) {
        throw new Error(
            "BLOCKED: set LOTTIE_WEB_PATH and LOTTIE_BROWSER_PATH to approved local files; no files are downloaded.",
        );
    }
    const resolvedPlayerPath = resolve(playerPath);
    const resolvedBrowserPath = resolve(browserPath);
    const [playerInfo, browserInfo] = await Promise.all([
        stat(resolvedPlayerPath),
        stat(resolvedBrowserPath),
        access(resolvedPlayerPath, constants.R_OK),
        access(resolvedBrowserPath, constants.X_OK),
    ]).then((results) => results);
    assert.ok(playerInfo.isFile(), "LOTTIE_WEB_PATH must be a file");
    assert.ok(browserInfo.isFile(), "LOTTIE_BROWSER_PATH must be an executable file");
    const playerBytes = await readFile(resolvedPlayerPath);
    const sha256 = createHash("sha256").update(playerBytes).digest("hex");
    assert.equal(sha256, PLAYER_SHA256, `Unexpected lottie-web ${PLAYER_VERSION} SHA-256`);
    return { playerBytes, playerPath: resolvedPlayerPath, browserPath: resolvedBrowserPath, sha256 };
}

/** Creates a white 12-frame AS3 fixture with one moving black rectangle per frame.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms fixture creation.
 */
async function createMovingRectangleFixture(runJsfl, pathURI) {
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active Lottie smoke document"); doc.backgroundColor = "#FFFFFF"; doc.width = ${WIDTH}; doc.height = ${HEIGHT}; doc.frameRate = ${FRAME_RATE}; var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), operationError = null, restoreError = null; if (!originalFill) throw new Error("Could not record toolbar fill"); var fill = doc.getCustomFill("toolbar"); fill.style = "solid"; fill.color = "#000000"; try { doc.setCustomFill(fill); timeline.layers[0].name = "lottie_smoke"; for (var key = 1; key < ${FRAME_COUNT}; key++) timeline.insertKeyframe(key); for (var frame = 0; frame < ${FRAME_COUNT}; frame++) { timeline.currentFrame = frame; var left = 40 + frame * 8; doc.addNewRectangle({left: left, top: 40, right: left + 60, bottom: 100}, 0, false, true); } } catch (error) { operationError = String(error); } finally { try { doc.selectNone(); doc.setCustomFill(originalFill); } catch (error) { restoreError = String(error); } } if (restoreError) throw new Error("Toolbar fill restore failed: " + restoreError); if (operationError) throw new Error(operationError); fl.setActiveWindow(doc); return true; })()`;
    assert.equal(await runValue(runJsfl, code, "create moving rectangle fixture"), true);
}

/** Captures each frame with Animate's PNG exporter into the evidence directory.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @returns Paths to all twelve captured PNG files.
 */
async function captureAnimateFrames(runJsfl, pathURI) {
    const framePaths = Array.from({ length: FRAME_COUNT }, (_, frame) =>
        join(animatePngDir, `frame-${String(frame).padStart(2, "0")}.png`),
    );
    const uris = framePaths.map((path) => pathToFileURL(path).href);
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active document before Lottie PNG capture"); var timeline = doc.getTimeline(), oldFrame = timeline.currentFrame, uris = ${JSON.stringify(uris)}; try { for (var frame = 0; frame < uris.length; frame++) { timeline.currentFrame = frame; if (!doc.exportPNG(uris[frame], true, true) || !FLfile.exists(uris[frame])) throw new Error("Animate PNG export failed at frame " + frame); } return uris.join("\\n"); } finally { timeline.currentFrame = oldFrame; } })()`;
    const result = String(await runValue(runJsfl, code, "capture Animate reference PNGs"));
    assert.deepEqual(result.split("\n"), uris, "Animate returned unexpected reference PNG paths");
    return framePaths;
}

/** Draws one stroked rectangle on a new blank keyframe after the moving-rectangle frames.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms the stroked rectangle was drawn.
 */
async function addStrokedRectangle(runJsfl, pathURI) {
    // unverified: getCustomStroke/setCustomStroke and the stroke contour layout of a stroked raw rectangle are untested in Animate.
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active document before stroked rectangle"); var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null; if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke"); var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"); fill.style = "solid"; fill.color = "#000000"; stroke.style = "solid"; stroke.color = "#FF0000"; stroke.thickness = 4; try { doc.setCustomFill(fill); doc.setCustomStroke(stroke); timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT}; doc.addNewRectangle({left: 40, top: 40, right: 100, bottom: 100}, 0, false, false); } catch (error) { operationError = String(error); } finally { try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); } catch (error) { restoreError = String(error); } } if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError); if (operationError) throw new Error(operationError); return true; })()`;
    assert.equal(await runValue(runJsfl, code, "draw stroked rectangle"), true);
}

/** Renders the exported animation offline and compares all frames.
 * @param animation Lottie JSON document.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param animateFrames Animate reference PNG paths.
 * @returns Per-frame comparison records and player metadata.
 */
async function renderAndCompare(animation, playerBytes, browserPath, animateFrames) {
    let browser;
    const frames = [];
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: animation.w, height: animation.h },
            deviceScaleFactor: 1,
            serviceWorkers: "block",
        });
        await page.route("**/*", (route) => route.abort("blockedbyclient"));
        await page.setContent(
            `<div id="stage" style="width:${animation.w}px;height:${animation.h}px;background:white"></div>`,
        );
        await page.addScriptTag({ content: playerBytes.toString("utf8") });
        await page.evaluate((data) => {
            globalThis.__lottieStatus = "loading";
            const instance = globalThis.lottie.loadAnimation({
                container: globalThis.document.getElementById("stage"),
                renderer: "svg",
                loop: false,
                autoplay: false,
                animationData: data,
            });
            globalThis.__lottie = instance;
            instance.setSubframe(false);
            instance.addEventListener(
                "DOMLoaded",
                () => {
                    globalThis.__lottieStatus = "loaded";
                },
                { once: true },
            );
            instance.addEventListener(
                "data_failed",
                () => {
                    globalThis.__lottieStatus = "failed:data_failed";
                },
                { once: true },
            );
            if (instance.isLoaded) {
                globalThis.__lottieStatus = "loaded";
            }
        }, animation);
        await page.waitForFunction(() => globalThis.__lottieStatus !== "loading", undefined, { timeout: 10000 });
        const loadStatus = await page.evaluate(() => globalThis.__lottieStatus);
        assert.equal(loadStatus, "loaded", `lottie-web load failed: ${loadStatus}`);
        // unverified: the pinned SHA-256 is the version guard; lottie.version is only recorded as the bundle reports it.
        const playerVersion = (await page.evaluate(() => globalThis.lottie.version)) ?? PLAYER_VERSION;
        await writeFile(
            join(outputDir, "player.json"),
            `${JSON.stringify({ pinnedVersion: PLAYER_VERSION, reportedVersion: playerVersion, sha256: PLAYER_SHA256 }, null, 2)}\n`,
        );

        for (let frame = 0; frame < FRAME_COUNT; frame++) {
            const frameName = `frame-${String(frame).padStart(2, "0")}.png`;
            const renderedPath = join(renderedDir, frameName);
            const differencePath = join(differenceDir, frameName);
            await page.evaluate((index) => globalThis.__lottie.goToAndStop(index, true), frame);
            const rendered = PNG.sync.read(await page.locator("#stage").screenshot({ omitBackground: false }));
            await writeFile(renderedPath, PNG.sync.write(rendered));
            const expected = PNG.sync.read(await readFile(animateFrames[frame]));
            const comparison = compareLottieFrames(expected, rendered);
            await writeFile(differencePath, PNG.sync.write(comparison.difference));
            const record = {
                frame,
                animatePng: animateFrames[frame],
                lottiePng: renderedPath,
                differencePng: differencePath,
                metrics: comparison.metrics,
                errors: comparison.errors,
                status: comparison.errors.length ? "fail" : "pass",
            };
            frames.push(record);
            await appendFile(logPath, `${JSON.stringify({ event: "frame-comparison", ...record })}\n`);
            if (comparison.errors.length) {
                const error = new Error(`Frame ${frame} comparison failed: ${comparison.errors.join("; ")}`);
                error.frames = frames;
                error.playerVersion = playerVersion;
                throw error;
            }
        }
        return { frames, playerVersion };
    } finally {
        await browser?.close();
    }
}

await mkdir(join(REPOSITORY, "verification-runs"), { recursive: true });
await mkdir(outputDir);
await Promise.all([mkdir(animatePngDir), mkdir(lottieDir), mkdir(renderedDir), mkdir(differenceDir)]);
await writeFile(logPath, "");
await writeFile(callsPath, "");

let document;
let browserMetadata;
let renderResult;
let failure;
let cleanupError;
let runJsfl;

try {
    browserMetadata = await checkRenderPrerequisites();
    assert.equal(await isAnimateRunning(), true, "Animate must already be running; refusing to launch it");

    const rawRunJsfl = toolHandler(registerRunJsfl);
    /**
     * Routes run_jsfl calls through the live MCP client and records their evidence.
     * @param args run_jsfl arguments.
     * @returns MCP run_jsfl response.
     */
    runJsfl = (args) => loggedCall("run_jsfl", args, () => rawRunJsfl(args));
    const exportLottie = toolHandler(registerExportLottie);
    /**
     * Dispatches export_lottie through the live execute_write entrance and records the response.
     * @param args export_lottie arguments.
     * @returns MCP execute_write response.
     */
    const runExportLottie = (args) => loggedCall("export_lottie", args, () => exportLottie(args));
    document = await createSavedAs3Document(
        runJsfl,
        pathToFileURL(join(outputDir, "lottie-render-smoke.fla")).href,
        "",
    );
    await createMovingRectangleFixture(runJsfl, document.pathURI);

    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir }),
        "export_lottie via execute_write",
    );
    assert.equal(exported.frameCount, FRAME_COUNT);
    assert.equal(exported.width, WIDTH);
    assert.equal(exported.height, HEIGHT);
    assert.equal(exported.frameRate, FRAME_RATE);
    assert.deepEqual(exported.diagnostics, [], "fixture should export without unsupported-content diagnostics");
    const animationPath = resolve(exported.path);
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assert.equal(animation.op - animation.ip, FRAME_COUNT);
    assert.equal(animation.w, WIDTH);
    assert.equal(animation.h, HEIGHT);
    await writeFile(join(outputDir, "animation.json"), `${JSON.stringify(animation, null, 2)}\n`);

    const animateFrames = await captureAnimateFrames(runJsfl, document.pathURI);
    renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        animateFrames,
    );
    console.log(`Lottie player ${renderResult.playerVersion}; SHA-256 ${browserMetadata.sha256}`);
    console.log(`Evidence: ${outputDir}`);

    // Runs after the render comparison so its evidence is already kept; frame 13 is outside the compared range.
    await addStrokedRectangle(runJsfl, document.pathURI);
    const strokeExport = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir, startFrame: FRAME_COUNT + 1, endFrame: FRAME_COUNT + 1 }),
        "export_lottie stroked rectangle via execute_write",
    );
    await writeFile(join(outputDir, "stroke-diagnostics.json"), `${JSON.stringify(strokeExport, null, 2)}\n`);
    assert.deepEqual(
        strokeExport.diagnostics,
        [{ frame: FRAME_COUNT + 1, layer: "lottie_smoke", kind: "stroke" }],
        "stroked rectangle should be skipped with a stroke diagnostic",
    );
} catch (error) {
    failure = error;
    if (Array.isArray(error?.frames)) {
        renderResult = { frames: error.frames, playerVersion: error.playerVersion };
    }
    console.error(`Lottie render smoke failed: ${error?.stack ?? error}`);
} finally {
    if (document) {
        try {
            await closeDocumentByPath(runJsfl ?? toolHandler(registerRunJsfl), document.pathURI);
        } catch (error) {
            cleanupError = error;
            console.error(
                `Disposable document cleanup failed for exact path ${document.pathURI}: ${error?.stack ?? error}`,
            );
        }
    }
    const summary = {
        status: failure || cleanupError ? "fail" : "pass",
        outputDir,
        documentPathURI: document?.pathURI ?? null,
        player: browserMetadata
            ? { version: PLAYER_VERSION, sha256: browserMetadata.sha256, path: browserMetadata.playerPath }
            : null,
        browserPath: browserMetadata?.browserPath ?? process.env.LOTTIE_BROWSER_PATH ?? null,
        frameCount: renderResult?.frames.length ?? 0,
        frames: renderResult?.frames ?? [],
        error: failure ? String(failure?.stack ?? failure) : null,
        cleanupError: cleanupError ? String(cleanupError?.stack ?? cleanupError) : null,
    };
    await writeFile(join(outputDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
}

if (failure || cleanupError) {
    throw new AggregateError(
        [failure, cleanupError].filter(Boolean),
        `Lottie render smoke failed; evidence: ${outputDir}`,
    );
}
console.log(`Lottie render smoke passed; ${FRAME_COUNT} frames compared. Evidence: ${outputDir}`);
