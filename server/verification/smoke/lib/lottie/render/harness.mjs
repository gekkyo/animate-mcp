// Shared helpers for the real-Animate Lottie smoke scenario (not in CI).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, appendFile, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";
import { FRAME_COUNT } from "./fixtures.mjs";
import { PLAYER_SHA256, PLAYER_VERSION } from "./player.mjs";

/** Returns the text of the first tool response item.
 * @param result Tool response.
 * @returns Error text or an empty string.
 */
export function toolMessage(result) {
    return result?.content?.find((item) => item?.type === "text")?.text ?? "";
}

/** Records a tool invocation and its result, including failures.
 * @param name Registered tool name.
 * @param args Tool arguments.
 * @param invoke Tool invocation.
 * @param callsPath Evidence log path for MCP call records.
 * @returns Tool result.
 */
export async function loggedCall(name, args, invoke, callsPath) {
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
export function requireToolSuccess(result, operation) {
    assert.equal(result?.isError, undefined, `${operation}: ${toolMessage(result)}`);
    assert.ok(result?.structuredContent, `${operation} returned no structured content`);
    return result.structuredContent;
}

/** Builds expected diagnostics from the persistent unsupported symbol fixtures.
 * @param startFrame First exported frame, 1-based.
 * @param frameCount Number of frames in the export range.
 * @returns Expected diagnostics in export order.
 */
export function expectedPersistentSymbolDiagnostics(startFrame, frameCount) {
    return [
        ...Array.from({ length: frameCount }, (_, index) => [
            { frame: startFrame + index, layer: "smoke_matrix_degenerate", kind: "matrix" },
            { frame: startFrame + index, layer: "smoke_color_effect", kind: "color-effect" },
        ]).flat(),
        // The text Graphic is now one symbol definition, so its diagnostic is symbol-local and
        // carries the inner layer name.
        { frame: 1, layer: "lottie_text_layer", kind: "text" },
    ];
}

/** Runs JSFL through the smoke client's run_jsfl tool.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param code JSFL source.
 * @param operation Operation description.
 * @returns JSFL primitive result.
 */
export async function runValue(runJsfl, code, operation) {
    const result = requireToolSuccess(await runJsfl({ code }), operation);
    return result.result;
}

/** Confirms local player/browser prerequisites without downloading anything.
 * @param bundledPlayer Bundled lottie-web path used when LOTTIE_WEB_PATH is unset.
 * @returns Player source bytes, checksum, and executable browser path.
 */
export async function checkRenderPrerequisites(bundledPlayer) {
    const playerPath = process.env.LOTTIE_WEB_PATH || bundledPlayer;
    const browserPath = process.env.LOTTIE_BROWSER_PATH;
    if (!browserPath) {
        throw new Error("BLOCKED: set LOTTIE_BROWSER_PATH to an approved local Chrome; no files are downloaded.");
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

/** Shortest wait for the first Run; a modal dialog blocks JSFL indefinitely. */
const PING_TIMEOUT_MS = 10_000;

/** Fails fast when Animate does not answer the first Run, usually because a modal dialog blocks it.
 * @param runJsfl Wrapped run_jsfl handler.
 * @returns The reachability preflight result.
 */
export async function pingAnimate(runJsfl) {
    const pending = runValue(
        runJsfl,
        "(function () { return typeof fl !== 'undefined' && !!fl.documents; })()",
        "Animate reachability preflight",
    );
    let timer;
    const unresponsive = new Promise((_, reject) => {
        timer = setTimeout(() => {
            const error = new Error(
                "Animate is not responding: check for a modal dialog (auto-recovery, library name conflict) and close it",
            );
            error.code = "ANIMATE_UNRESPONSIVE";
            reject(error);
        }, PING_TIMEOUT_MS);
        timer.unref();
    });
    try {
        return await Promise.race([pending, unresponsive]);
    } finally {
        clearTimeout(timer);
    }
}

/** Records instance playback and matrix values across parent keyframes.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @returns One tab-delimited record per symbol instance and parent frame.
 */
export async function inspectSymbolPlayback(runJsfl, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM(), timeline = doc.getTimeline(), oldFrame = timeline.currentFrame, rows = [];
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected document during symbol playback inspection");
        try {
            for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
                var layer = timeline.layers[layerIndex];
                if (String(layer.name).indexOf("smoke_graphic_") !== 0 &&
                    layer.name !== "smoke_movieclip" && layer.name !== "smoke_color_effect" &&
                    layer.name !== "smoke_matrix_degenerate") continue;
                for (var frameIndex = 0; frameIndex < ${FRAME_COUNT}; frameIndex++) {
                    var frame = layer.frames[frameIndex], instance = frame && frame.elements && frame.elements[0];
                    if (!instance) continue;
                    timeline.currentFrame = frameIndex;
                    var matrix = instance.matrix;
                    rows.push([layer.name, frameIndex, instance.firstFrame, instance.loop, instance.colorMode,
                        instance.colorAlphaPercent, instance.rotation,
                        matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty, instance.lastFrame].join("\\t"));
                }
            }
            return rows.join("\\n");
        } finally { timeline.currentFrame = oldFrame; }
    })()`;
    return String(await runValue(runJsfl, code, "inspect Graphic frame progression"));
}

/** Captures each frame with Animate's PNG exporter into the evidence directory.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @param frameCount Number of frames to capture from firstFrame.
 * @param directory Evidence directory for the PNG files.
 * @param firstFrame Zero-based first timeline frame to capture.
 * @returns Paths to all captured PNG files.
 */
export async function captureAnimateFrames(runJsfl, pathURI, frameCount = FRAME_COUNT, directory, firstFrame = 0) {
    const framePaths = Array.from({ length: frameCount }, (_, frame) =>
        join(directory, `frame-${String(frame).padStart(2, "0")}.png`),
    );
    const uris = framePaths.map((path) => pathToFileURL(path).href);
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active document before Lottie PNG capture"); var timeline = doc.getTimeline(), oldFrame = timeline.currentFrame, uris = ${JSON.stringify(uris)}; try { for (var frame = 0; frame < uris.length; frame++) { timeline.currentFrame = ${firstFrame} + frame; if (!doc.exportPNG(uris[frame], true, true) || !FLfile.exists(uris[frame])) throw new Error("Animate PNG export failed at frame " + (${firstFrame} + frame)); } return uris.join("\\n"); } finally { timeline.currentFrame = oldFrame; } })()`;
    const result = String(await runValue(runJsfl, code, "capture Animate reference PNGs"));
    assert.deepEqual(result.split("\n"), uris, "Animate returned unexpected reference PNG paths");
    return framePaths;
}

/** Finds the exported shape layer whose first path starts at the fixture's left/top (both, since fixtures share columns).
 * @param animation Lottie JSON.
 * @param left Minimum x of the fixture's first path.
 * @param top Minimum y of the fixture's first path.
 * @returns The matching Lottie layer, or undefined.
 */
export function findShapeLayer(animation, left, top) {
    const found = animation.layers.find((candidate) => {
        const vertices = shapeItems(candidate).find(({ ty }) => ty === "sh")?.ks?.k?.[0]?.s?.[0]?.v;
        return (
            vertices &&
            Math.min(...vertices.map(([x]) => x)) === left &&
            Math.min(...vertices.map(([, y]) => y)) === top
        );
    });
    // Callers read `shapes` as the flat item list, so hand back the unwrapped view.
    return found && { ...found, shapes: shapeItems(found) };
}

/** Returns a shape layer's items, looking inside the single group the exporter wraps them in.
 * @param layer Lottie shape layer.
 * @returns The group's items, or the layer's shapes when it holds no single group.
 */
export function shapeItems(layer) {
    const shapes = layer.shapes ?? [];
    return shapes.length === 1 && shapes[0].ty === "gr" ? shapes[0].it : shapes;
}

/** Captures the dedicated stroke frame from Animate and lottie-web for band-pixel comparison.
 * @param runJsfl Wrapped run_jsfl tool handler.
 * @param pathURI Exact disposable document URI.
 * @param animation Lottie animation containing the stroke frame.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param fixtures Animate-readback stroke fixtures and their stage positions.
 * @param paths Animate reference and Lottie rendered evidence directories.
 * @returns Expected and rendered red stroke-band pixel counts.
 */
export async function compareStrokeBand(runJsfl, pathURI, animation, playerBytes, browserPath, fixtures, paths) {
    const referencePath = join(paths.animatePngDir, "stroke-band.png");
    const referenceURI = pathToFileURL(referencePath).href;
    const capture = await runValue(
        runJsfl,
        `(function(){var doc=fl.getDocumentDOM();if(!doc||doc.pathURI!==${JSON.stringify(pathURI)})throw new Error("Unexpected document before stroke PNG capture");var t=doc.getTimeline(),old=t.currentFrame;try{t.currentFrame=${FRAME_COUNT};if(!doc.exportPNG(${JSON.stringify(referenceURI)},true,true)||!FLfile.exists(${JSON.stringify(referenceURI)}))throw new Error("Stroke reference PNG export failed");return true}finally{t.currentFrame=old}})()`,
        "capture Animate stroke-band PNG",
    );
    assert.equal(capture, true);
    let browser;
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: animation.w, height: animation.h },
            deviceScaleFactor: 1,
        });
        await page.setContent(
            `<div id="stage" style="width:${animation.w}px;height:${animation.h}px;background:white"></div>`,
        );
        await page.addScriptTag({ content: playerBytes.toString("utf8") });
        await page.evaluate((data) => {
            const instance = globalThis.lottie.loadAnimation({
                container: globalThis.document.getElementById("stage"),
                renderer: "svg",
                loop: false,
                autoplay: false,
                animationData: data,
            });
            globalThis.__strokeLottie = instance;
        }, animation);
        await page.waitForFunction(() => globalThis.__strokeLottie?.isLoaded, undefined, { timeout: 10000 });
        await page.evaluate(() => globalThis.__strokeLottie.goToAndStop(0, true));
        const renderedPath = join(paths.renderedDir, "stroke-band.png");
        const renderedPng = PNG.sync.read(await page.locator("#stage").screenshot({ omitBackground: false }));
        await writeFile(renderedPath, PNG.sync.write(renderedPng));
        /** Counts red pixels in a bounded region.
         * @param png Decoded PNG image.
         * @param region Region bounds.
         * @returns Number of red band pixels.
         */
        const countRedPixels = (png, region) => {
            let count = 0;
            for (let y = region.top; y <= region.bottom; y++) {
                for (let x = region.left; x <= region.right; x++) {
                    const offset = (y * png.width + x) * 4;
                    if (png.data[offset] > 150 && png.data[offset + 1] < 80 && png.data[offset + 2] < 80) {
                        count++;
                    }
                }
            }
            return count;
        };
        const animatePng = PNG.sync.read(await readFile(referencePath));
        const bandRegion = { left: 35, top: 35, right: 105, bottom: 105 };
        const expectedBand = countRedPixels(animatePng, bandRegion);
        const actualBand = countRedPixels(renderedPng, bandRegion);
        assert.ok(
            expectedBand > 0 && actualBand > 0,
            `Stroke band pixels missing: Animate=${expectedBand}, Lottie=${actualBand}`,
        );
        assert.ok(
            Math.abs(expectedBand - actualBand) <= Math.max(12, expectedBand * 0.15),
            "Stroke band pixel counts differ",
        );

        const joinEnums = { miter: 1, round: 2, bevel: 3 };
        const cornerComparisons = fixtures.joins.map(({ join, left, top }) => {
            const expectedLj = joinEnums[join];
            assert.ok(expectedLj, `Unexpected Animate join readback: ${join}`);
            const layer = findShapeLayer(animation, left, top);
            assert.ok(layer, `No Lottie shape layer found at x=${left}, y=${top}`);
            const stroke = layer.shapes.find(({ ty }) => ty === "st");
            assert.equal(stroke?.lj, expectedLj, `${join} Animate readback must map to exported lj`);
            const cornerRegion = { left: left - 20, top: top - 20, right: left - 1, bottom: top - 1 };
            const animateRedPixels = countRedPixels(animatePng, cornerRegion);
            const lottieRedPixels = countRedPixels(renderedPng, cornerRegion);
            assert.ok(
                Math.abs(animateRedPixels - lottieRedPixels) <= Math.max(12, animateRedPixels * 0.15),
                `${join} corner pixels differ: Animate=${animateRedPixels}, Lottie=${lottieRedPixels}`,
            );
            return { join, lj: stroke.lj, animateRedPixels, lottieRedPixels, region: cornerRegion };
        });
        const miterPixels = cornerComparisons.find(({ join }) => join === "miter").animateRedPixels;
        for (const join of ["round", "bevel"]) {
            const otherPixels = cornerComparisons.find((item) => item.join === join).animateRedPixels;
            assert.ok(
                Math.abs(miterPixels - otherPixels) >= 15,
                `Fixture does not distinguish miter and ${join} corners: ${miterPixels} vs ${otherPixels}`,
            );
        }
        const alphaLayer = findShapeLayer(animation, fixtures.alpha.left, fixtures.alpha.top);
        const alphaStroke = alphaLayer?.shapes.find(({ ty }) => ty === "st");
        assert.ok(alphaStroke, "Dedicated translucent shape exports a stroke item");
        const opacity = alphaStroke.o?.k;
        const opacityValues = Array.isArray(opacity) ? opacity.map(({ s }) => s?.[0]) : [opacity];
        assert.ok(
            opacityValues.some((value) => Math.abs(value - 50) <= 1),
            `#FF000080 must export stroke opacity near 50%, got ${JSON.stringify(opacity)}`,
        );
        const alphaRegion = { left: 460, top: 17, right: 500, bottom: 25 };
        let comparedPixels = 0;
        let colorDifference = 0;
        for (let y = alphaRegion.top; y <= alphaRegion.bottom; y++) {
            for (let x = alphaRegion.left; x <= alphaRegion.right; x++) {
                const offset = (y * animatePng.width + x) * 4;
                /**
                 * Composites one channel over white, since Animate's PNG keeps transparency.
                 * @param {{data: Uint8Array}} png Decoded image.
                 * @param {number} channel RGB channel index.
                 * @returns {number} Channel value over white.
                 */
                const overWhite = (png, channel) => {
                    const alpha = png.data[offset + 3] / 255;
                    return png.data[offset + channel] * alpha + 255 * (1 - alpha);
                };
                if (overWhite(animatePng, 1) > 245) {
                    continue;
                }
                for (let channel = 0; channel < 3; channel++) {
                    colorDifference += Math.abs(overWhite(animatePng, channel) - overWhite(renderedPng, channel));
                }
                comparedPixels++;
            }
        }
        assert.ok(comparedPixels > 0, "Animate translucent stroke band has sample pixels");
        const meanColorDifference = colorDifference / (comparedPixels * 3);
        assert.ok(
            meanColorDifference <= 20,
            `Translucent stroke pixels differ: mean RGB error=${meanColorDifference.toFixed(2)}`,
        );
        return {
            animateRedPixels: expectedBand,
            lottieRedPixels: actualBand,
            animatePng: referencePath,
            lottiePng: renderedPath,
            joinCorners: cornerComparisons,
            translucentStroke: {
                color: fixtures.alpha.color,
                opacity: opacity,
                comparedPixels,
                meanColorDifference,
                region: alphaRegion,
            },
        };
    } finally {
        await browser?.close();
    }
}

/** Compares an isolated open-graph stroke against lottie-web by red-pixel coverage.
 * @param runJsfl Wrapped run_jsfl tool handler.
 * @param pathURI Exact disposable document URI.
 * @param animation Single-frame Lottie animation.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param fixture Open graph frame and comparison bounds.
 * @param tag Evidence filename and diagnostic label.
 * @param paths Animate reference and Lottie rendered evidence directories.
 * @returns Animate/Lottie red-pixel counts and image paths.
 */
export async function compareOpenGraphRender(
    runJsfl,
    pathURI,
    animation,
    playerBytes,
    browserPath,
    fixture,
    tag,
    paths,
) {
    const referencePath = join(paths.animatePngDir, `${tag}-animate.png`);
    const referenceURI = pathToFileURL(referencePath).href;
    const capture = await runValue(
        runJsfl,
        `(function(){var doc=fl.getDocumentDOM();if(!doc||doc.pathURI!==${JSON.stringify(pathURI)})throw new Error("Unexpected document before open graph PNG capture");var timeline=doc.getTimeline(),oldFrame=timeline.currentFrame;try{timeline.currentFrame=${fixture.frame};if(!doc.exportPNG(${JSON.stringify(referenceURI)},true,true)||!FLfile.exists(${JSON.stringify(referenceURI)}))throw new Error("Open graph reference PNG export failed");return true}finally{timeline.currentFrame=oldFrame}})()`,
        `capture Animate ${tag} PNG`,
    );
    assert.equal(capture, true);
    let browser;
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: animation.w, height: animation.h },
            deviceScaleFactor: 1,
        });
        await page.setContent(
            `<div id="stage" style="width:${animation.w}px;height:${animation.h}px;background:white"></div>`,
        );
        await page.addScriptTag({ content: playerBytes.toString("utf8") });
        await page.evaluate((data) => {
            const instance = globalThis.lottie.loadAnimation({
                container: globalThis.document.getElementById("stage"),
                renderer: "svg",
                loop: false,
                autoplay: false,
                animationData: data,
            });
            globalThis.__openGraphLottie = instance;
        }, animation);
        await page.waitForFunction(() => globalThis.__openGraphLottie?.isLoaded, undefined, { timeout: 10000 });
        await page.evaluate(() => globalThis.__openGraphLottie.goToAndStop(0, true));
        const renderedPath = join(paths.renderedDir, `${tag}-lottie.png`);
        const rendered = PNG.sync.read(await page.locator("#stage").screenshot({ omitBackground: false }));
        await writeFile(renderedPath, PNG.sync.write(rendered));
        const expected = PNG.sync.read(await readFile(referencePath));
        /** Counts red pixels inside the fixture's bounding box.
         * @param png Decoded image.
         * @returns Number of red pixels.
         */
        const countRedPixels = (png) => {
            let count = 0;
            for (let y = fixture.top; y <= fixture.bottom; y++) {
                for (let x = fixture.left; x <= fixture.right; x++) {
                    const offset = (y * png.width + x) * 4;
                    if (
                        png.data[offset] > 150 &&
                        png.data[offset + 1] < 100 &&
                        png.data[offset + 2] < 100 &&
                        png.data[offset + 3] > 0
                    ) {
                        count++;
                    }
                }
            }
            return count;
        };
        const animateRedPixels = countRedPixels(expected);
        const lottieRedPixels = countRedPixels(rendered);
        assert.ok(animateRedPixels > 0 && lottieRedPixels > 0, `${tag} red stroke missing in Animate or lottie-web`);
        assert.ok(
            Math.abs(animateRedPixels - lottieRedPixels) <= Math.max(20, animateRedPixels * 0.2),
            `${tag} stroke pixel counts differ: Animate=${animateRedPixels}, Lottie=${lottieRedPixels}`,
        );
        return { tag, animateRedPixels, lottieRedPixels, animatePng: referencePath, lottiePng: renderedPath };
    } finally {
        await browser?.close();
    }
}
