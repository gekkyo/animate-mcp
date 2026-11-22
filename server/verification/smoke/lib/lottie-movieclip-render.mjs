// Published-Canvas MovieClip capture and comparison for the Lottie smoke (not in CI).
// Renderer details and the capture method are recorded in docs/animate-quirks.md.
import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

export const MOVIECLIP_FRAME_COUNT = 12;
export const MOVIECLIP_FRAME_RATE = 24;
export const MOVIECLIP_WIDTH = 550;
export const MOVIECLIP_HEIGHT = 400;

const CREATEJS_DEFAULT_PATH =
    "/Applications/Adobe Animate 2027/Adobe Animate 2027.app/Contents/Common/Configuration/Publish/Canvas/libs/1.0.0/createjs.min.js";

/**
 * Reads the createjs bundle that the published HTML template requests from code.createjs.com.
 * @returns Bundle source text.
 */
async function readCreatejsSource() {
    const path = process.env.CREATEJS_PATH || CREATEJS_DEFAULT_PATH;
    const info = await stat(path).catch(() => null);
    assert.ok(info?.isFile(), `Published Canvas capture needs createjs; set CREATEJS_PATH (tried ${path})`);
    return readFile(path, "utf8");
}

/**
 * Builds the MovieClip fixture in the open HTML5 Canvas document.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms the fixture.
 */
async function createMovieClipFixture(runValue, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected MovieClip smoke document");
        var timeline = doc.getTimeline(), fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${MOVIECLIP_WIDTH};
            doc.height = ${MOVIECLIP_HEIGHT};
            doc.frameRate = ${MOVIECLIP_FRAME_RATE};
            fill.style = "solid";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            var palette = ["#FF0000", "#00AA00", "#0000FF", "#FF00FF", "#008080"];
        /** Creates a MovieClip whose frames show distinct colors at distinct offsets.
         * @param name Library item name.
         * @param count Frame count.
         * @param scriptFrame Zero-based frame that receives the script, or -1.
         * @param script Frame script source.
         * @returns Nothing.
         */
        function makeClip(name, count, scriptFrame, script) {
            if (!doc.library.addNewItem("movie clip", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            for (var key = 1; key < count; key++) { inner.currentLayer = 0; inner.insertKeyframe(key); }
            for (var frame = 0; frame < count; frame++) {
                inner.currentFrame = frame;
                fill.color = palette[frame % palette.length];
                doc.setCustomFill(fill);
                doc.addNewRectangle({left: frame * 20, top: 0, right: frame * 20 + 20, bottom: 20}, 0, false, true);
            }
            // The fixture depends on unstroked rectangles, so read the drawn edges back. A toolbar
            // noStroke readback is not a reliable check here (the drawn edge is, see lottie-fixtures).
            var drawn = inner.layers[0].frames[0] && inner.layers[0].frames[0].elements;
            var drawnShape = drawn && drawn[0] && (drawn[0].contours ? drawn[0] : drawn[0].shape);
            if (!drawnShape) throw new Error(name + " drew no shape");
            for (var contourIndex = 0; contourIndex < drawnShape.contours.length; contourIndex++) {
                var drawnEdge = drawnShape.contours[contourIndex].getHalfEdge(), firstEdgeId = drawnEdge && drawnEdge.id;
                for (var edgeStep = 0; drawnEdge && edgeStep < 128; edgeStep++) {
                    var drawnStroke = drawnEdge.getEdge().stroke;
                    if (drawnStroke && drawnStroke.style !== "noStroke") {
                        throw new Error(name + " rectangle has a stroke: " + drawnStroke.style);
                    }
                    drawnEdge = drawnEdge.getNext();
                    if (drawnEdge && String(drawnEdge.id) === String(firstEdgeId)) break;
                }
            }
            if (scriptFrame >= 0) {
                var scriptKey = inner.layers[0].frames[scriptFrame];
                if (!scriptKey || scriptKey.startFrame !== scriptFrame) throw new Error(name + " script frame is not a keyframe");
                scriptKey.actionScript = script;
                if (scriptKey.actionScript !== script) throw new Error(name + " script readback differs");
            }
            doc.exitEditMode();
        }
        /** Places one instance and holds it through the exported stage range.
         * @param name Library item name.
         * @param layerName Stage layer name.
         * @param x Stage x of the symbol center.
         * @param y Stage y of the symbol center.
         * @param startFrame Zero-based first exposed frame.
         * @returns The new layer's index.
         */
        function place(name, layerName, x, y, startFrame) {
            timeline = doc.getTimeline();
            var layer = timeline.addNewLayer(layerName, "normal", true);
            timeline.currentLayer = layer;
            // A new layer may inherit the current timeline length; only add the missing frames.
            var layerFrames = timeline.layers[layer].frames.length;
            if (layerFrames < ${MOVIECLIP_FRAME_COUNT}) {
                timeline.insertFrames(${MOVIECLIP_FRAME_COUNT} - layerFrames, false, 0);
            }
            if (startFrame > 0) timeline.insertBlankKeyframe(startFrame);
            timeline.currentFrame = startFrame;
            if (!doc.library.addItemToDocument({x: x, y: y}, name)) throw new Error("Could not place " + name);
            return layer;
        }
        makeClip("mc_loop", 3, -1, "");
        makeClip("mc_stop", 5, 2, "this.stop();");
        makeClip("mc_one", 1, -1, "");
        place("mc_loop", "mc_layer_a", 60, 60, 0);
        place("mc_loop", "mc_layer_b", 120, 60, 0);
        place("mc_stop", "mc_layer_stop", 260, 60, 0);
        place("mc_one", "mc_layer_one", 420, 60, 0);
        place("mc_loop", "mc_layer_late", 60, 220, 3);
        // A keyframe that only moves one instance: a published clip keeps playing through it, so the
        // export must continue the playhead instead of restarting it.
        var moveLayer = place("mc_loop", "mc_layer_move", 300, 300, 0);
        timeline.currentLayer = moveLayer;
        timeline.currentFrame = 4;
        timeline.insertKeyframe(4);
        var moveFrames = timeline.layers[moveLayer].frames, movedInstance = null;
        for (var moveIndex = 0; moveIndex < moveFrames.length; moveIndex++) {
            var moveFrame = moveFrames[moveIndex];
            if (moveFrame && moveFrame.startFrame === moveIndex && moveIndex >= 3 && moveIndex <= 4 &&
                moveFrame.elements && moveFrame.elements.length) {
                movedInstance = moveFrame.elements[0];
            }
        }
        if (!movedInstance) throw new Error("Move keyframe missing: " + moveFrames.length + " frames");
        var movedFrom = movedInstance.x;
        movedInstance.x = movedFrom + 20;
        if (Math.abs(movedInstance.x - (movedFrom + 20)) > 0.5) {
            throw new Error("Move keyframe x readback differs: " + movedInstance.x);
        }
        timeline.currentFrame = 0;
        var stageFrames = 0;
        for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
            if (timeline.layers[layerIndex].frames.length > stageFrames) {
                stageFrames = timeline.layers[layerIndex].frames.length;
            }
        }
            if (stageFrames !== ${MOVIECLIP_FRAME_COUNT}) {
                throw new Error("MovieClip fixture timeline is " + stageFrames + " frames");
            }
            return true;
        } finally {
            fill.style = originalFillStyle;
            fill.color = originalFillColor;
            stroke.style = originalStrokeStyle;
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
        }
    })()`;
    assert.equal(await runValue(code, "create MovieClip fixture"), true);
}

/**
 * Captures the published Canvas movie at deterministic frames.
 * @param htmlPath Published HTML path.
 * @param outputDir Evidence directory for the captured PNGs.
 * @param browserPath Local Chrome executable.
 * @returns Captured PNG paths and the canvas size.
 */
async function capturePublishedFrames(htmlPath, outputDir, browserPath) {
    const createjs = await readCreatejsSource();
    const framesDir = join(outputDir, "published-png");
    await mkdir(framesDir, { recursive: true });
    const html = await readFile(htmlPath, "utf8");
    assert.match(html, /canvas/, "published HTML has no canvas container");
    let browser;
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: MOVIECLIP_WIDTH, height: MOVIECLIP_HEIGHT },
            deviceScaleFactor: 1,
            serviceWorkers: "block",
        });
        await page.route("**/*", (route) => {
            const url = route.request().url();
            if (url.startsWith("https://code.createjs.com/")) {
                return route.fulfill({ status: 200, contentType: "application/javascript", body: createjs });
            }
            return url.startsWith("file:") || url.startsWith("data:")
                ? route.continue()
                : route.abort("blockedbyclient");
        });
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await page.waitForFunction(() => globalThis.stage && globalThis.exportRoot && globalThis.canvas, undefined, {
            timeout: 15000,
        });
        const size = await page.evaluate(() => ({
            width: globalThis.canvas.width,
            height: globalThis.canvas.height,
        }));
        assert.deepEqual(
            size,
            { width: MOVIECLIP_WIDTH, height: MOVIECLIP_HEIGHT },
            "published Canvas size differs from the fixture",
        );
        // The published root and its MovieClips advance one frame per tick (ticket 01 probe).
        await page.evaluate(() => {
            const cjs = globalThis.createjs;
            cjs.Ticker.removeAllEventListeners("tick");
            cjs.Ticker.paused = true;
            globalThis.stage.tickOnUpdate = false;
            /** Resets one clip and every MovieClip below it.
             * @param clip Published MovieClip.
             * @returns Nothing.
             */
            const reset = (clip) => {
                clip.gotoAndPlay(0);
                clip._skipAdvance = false;
                for (const child of clip.children) {
                    if (child instanceof cjs.MovieClip) {
                        reset(child);
                    }
                }
            };
            reset(globalThis.exportRoot);
            globalThis.stage.update();
        });
        const framePaths = [];
        for (let step = 0; step < MOVIECLIP_FRAME_COUNT; step++) {
            if (step > 0) {
                await page.evaluate((delta) => {
                    globalThis.exportRoot._tick({ delta });
                    globalThis.stage.update();
                }, 1000 / MOVIECLIP_FRAME_RATE);
            }
            const dataUrl = await page.evaluate(() => globalThis.canvas.toDataURL("image/png"));
            const framePath = join(framesDir, `frame-${String(step).padStart(2, "0")}.png`);
            await writeFile(framePath, Buffer.from(dataUrl.split(",")[1], "base64"));
            framePaths.push(framePath);
        }
        return { framePaths, size };
    } finally {
        await browser?.close();
    }
}

/**
 * Exports the fixture, captures its published movie and compares both against lottie-web.
 * @param options Document, tools and evidence paths for the comparison.
 * @param options.document Disposable Canvas document name and path URI.
 * @param options.outputDir Evidence directory for this comparison.
 * @param options.browserMetadata Player bytes, checksum and browser path.
 * @param options.runValue Runs JSFL and returns its result.
 * @param options.runExportLottie Calls export_lottie through the live entrance.
 * @param options.requireToolSuccess Asserts a successful tool response.
 * @param options.publishDocument Publishes the open document.
 * @param options.renderAndCompare Renders Lottie frames and compares them to the reference images.
 * @param options.logPath Run log path.
 * @returns Comparison result, captured frames and the published HTML path.
 */
export async function runMovieClipComparison(options) {
    const { document, outputDir, browserMetadata, runValue, runExportLottie, requireToolSuccess, publishDocument } =
        options;
    await createMovieClipFixture(runValue, document.pathURI);
    const published = requireToolSuccess(await publishDocument({ document: document.name }), "publish Canvas movie");
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const stem = (document.pathURI.split("/").at(-1) ?? "").replace(/\.fla$/i, "");
    const htmlPath = join(outputDir, `${stem}.html`);
    assert.ok((await stat(htmlPath).catch(() => null))?.isFile(), `publish wrote no HTML beside the FLA: ${htmlPath}`);
    const lottieDir = join(outputDir, "lottie");
    await mkdir(lottieDir, { recursive: true });
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir }),
        "export_lottie MovieClip fixture",
    );
    assert.equal(exported.frameCount, MOVIECLIP_FRAME_COUNT);
    const animation = JSON.parse(await readFile(exported.path, "utf8"));
    const capture = await capturePublishedFrames(htmlPath, outputDir, browserMetadata.browserPath);
    const renderResult = await options.renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir,
            renderedDir: join(outputDir, "lottie-png"),
            differenceDir: join(outputDir, "difference-png"),
            logPath: options.logPath,
            frameCount: MOVIECLIP_FRAME_COUNT,
        },
    );
    return {
        htmlPath,
        published: capture.framePaths,
        animationPath: exported.path,
        diagnostics: exported.diagnostics,
        frames: renderResult.frames,
        playerVersion: renderResult.playerVersion,
    };
}

/**
 * Summarizes the exported MovieClip layers and assets for the smoke summary.
 * @param animation Exported Lottie animation.
 * @returns Layer and remap facts used for the summary.
 */
export function movieClipSummary(animation) {
    return {
        movieLayers: animation.layers
            .filter((layer) => layer.refId?.startsWith("comp_mc_"))
            .map((layer) => ({ name: layer.nm, refId: layer.refId, ip: layer.ip, op: layer.op })),
        assets: animation.assets.map(({ id }) => id),
    };
}
