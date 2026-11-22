// Published-Canvas MovieClip capture and comparison for the Lottie smoke (not in CI).
// Renderer details and the capture method are recorded in docs/animate-quirks.md.
import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";

import { renderLottieFrame, withLottiePlayer } from "./lottie-render.mjs";

export const MOVIECLIP_FRAME_COUNT = 12;
export const MOVIECLIP_FRAME_RATE = 24;
export const MOVIECLIP_WIDTH = 550;
export const MOVIECLIP_HEIGHT = 400;

// The edges fixture carries one extra band for an animated ancestor, so it is taller than the main one.
const EDGE_HEIGHT = 480;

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
        /** Draws one distinct-colored rectangle per frame, so the inner frame is readable from a pixel.
         * @param inner Symbol timeline.
         * @param count Frame count.
         * @param paletteShift Palette offset for the first frame.
         * @returns Nothing.
         */
        function drawFrames(inner, count, paletteShift) {
            for (var key = 1; key < count; key++) { inner.currentLayer = 0; inner.insertKeyframe(key); }
            for (var frame = 0; frame < count; frame++) {
                inner.currentFrame = frame;
                fill.color = palette[(frame + paletteShift) % palette.length];
                doc.setCustomFill(fill);
                doc.addNewRectangle({left: frame * 20, top: 0, right: frame * 20 + 20, bottom: 20}, 0, false, true);
            }
        }
        /** Asserts the frames just drawn hold unstroked rectangles on the item's first frame.
         * @param name Library item name for the failure message.
         * @param inner Symbol timeline.
         * @returns Nothing.
         */
        function assertUnstroked(name, inner) {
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
        }
        /** Creates a MovieClip whose frames show distinct colors at distinct offsets.
         * @param name Library item name.
         * @param count Frame count.
         * @param extra Optional script frame, script source, label frame and palette offset.
         * @returns Nothing.
         */
        function makeClip(name, count, extra) {
            extra = extra || {};
            if (!doc.library.addNewItem("movie clip", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            drawFrames(inner, count, extra.paletteShift || 0);
            assertUnstroked(name, inner);
            if (inner.frameCount !== count) throw new Error(name + " timeline is " + inner.frameCount + " frames");
            if (extra.scriptFrame >= 0) {
                var scriptKey = inner.layers[0].frames[extra.scriptFrame];
                if (!scriptKey || scriptKey.startFrame !== extra.scriptFrame) {
                    throw new Error(name + " script frame is not a keyframe");
                }
                scriptKey.actionScript = extra.script;
                if (scriptKey.actionScript !== extra.script) throw new Error(name + " script readback differs");
            }
            if (extra.labelFrame >= 0) {
                // A goto script needs a frame label the published movie also publishes.
                var labelKey = inner.layers[0].frames[extra.labelFrame];
                if (!labelKey || labelKey.startFrame !== extra.labelFrame) {
                    throw new Error(name + " label frame is not a keyframe");
                }
                labelKey.name = "mid";
                if (labelKey.name !== "mid" || labelKey.labelType !== "name") {
                    throw new Error(name + " label readback differs: " + labelKey.name + "/" + labelKey.labelType);
                }
            }
            doc.exitEditMode();
        }
        /** Creates a Graphic whose frames show distinct colors at distinct offsets.
         * @param name Library item name.
         * @param count Frame count.
         * @returns Nothing.
         */
        function makeGraphic(name, count) {
            if (!doc.library.addNewItem("graphic", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            drawFrames(inner, count, 0);
            assertUnstroked(name, inner);
            if (inner.frameCount !== count) throw new Error(name + " timeline is " + inner.frameCount + " frames");
            doc.exitEditMode();
        }
        /** Places one instance and holds it through the exported stage range.
         * @param name Library item name.
         * @param layerName Stage layer name.
         * @param x Stage x of the symbol center.
         * @param y Stage y of the symbol center.
         * @param startFrame Zero-based first exposed frame.
         * @returns Nothing.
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
        }
        /** Finds a stage layer by name: a layer added above the current layer shifts earlier indices.
         * @param layerName Stage layer name.
         * @returns The layer's index, or -1.
         */
        function stageLayerIndex(layerName) {
            var current = doc.getTimeline();
            for (var index = 0; index < current.layers.length; index++) {
                if (current.layers[index].name === layerName) return index;
            }
            return -1;
        }
        makeClip("mc_loop", 3);
        makeClip("mc_stop", 5, {scriptFrame: 2, script: "this.stop();"});
        makeClip("mc_one", 1);
        // A blue one-frame clip that overlaps mc_one on a higher layer: z-order between instance rows.
        makeClip("mc_blue", 1, {paletteShift: 2});
        // Label jumps: the published movie resolves the label, so the exported playhead must too.
        makeClip("mc_goto_play", 5, {scriptFrame: 0, script: 'this.gotoAndPlay("mid");', labelFrame: 3});
        makeClip("mc_goto_stop", 5, {scriptFrame: 0, script: 'this.gotoAndStop("mid");', labelFrame: 3});
        // A partially exposed three-frame Graphic: stage frames 8-11 play inner 0,1,2 and wrap to 0.
        makeGraphic("g_wrap", 3);
        place("mc_loop", "mc_layer_a", 60, 60, 0);
        place("mc_loop", "mc_layer_b", 120, 60, 0);
        place("mc_stop", "mc_layer_stop", 260, 60, 0);
        place("mc_one", "mc_layer_one", 420, 60, 0);
        place("mc_loop", "mc_layer_late", 60, 220, 3);
        place("g_wrap", "mc_layer_wrap", 60, 160, 8);
        place("mc_goto_play", "mc_layer_goto_play", 200, 160, 0);
        place("mc_goto_stop", "mc_layer_goto_stop", 340, 160, 0);
        place("mc_one", "mc_layer_z_under", 200, 340, 0);
        place("mc_blue", "mc_layer_z_over", 200, 340, 0);
        timeline.currentFrame = 8;
        var wrapLayerIndex = stageLayerIndex("mc_layer_wrap");
        if (wrapLayerIndex < 0) throw new Error("Wrap Graphic layer missing");
        var wrapFrames = timeline.layers[wrapLayerIndex].frames, wrapElement = wrapFrames[8].elements[0];
        if (wrapFrames[8].startFrame !== 8 || wrapFrames[7].elements.length ||
            !wrapElement || wrapElement.libraryItem.name !== "g_wrap" ||
            wrapElement.symbolType !== "graphic" || wrapElement.loop !== "loop" || wrapElement.firstFrame !== 0) {
            throw new Error("Wrap Graphic exposure readback differs: start=" + wrapFrames[8].startFrame +
                " before=" + wrapFrames[7].elements.length + " item=" + (wrapElement && wrapElement.libraryItem.name) +
                " type=" + (wrapElement && wrapElement.symbolType) + " loop=" + (wrapElement && wrapElement.loop) +
                " first=" + (wrapElement && wrapElement.firstFrame));
        }
        timeline.currentFrame = 0;
        var underLayerIndex = stageLayerIndex("mc_layer_z_under"), overLayerIndex = stageLayerIndex("mc_layer_z_over");
        if (underLayerIndex !== 1 || overLayerIndex !== 0) {
            throw new Error("Overlap layer order differs: " + underLayerIndex + "/" + overLayerIndex);
        }
        var underElement = timeline.layers[underLayerIndex].frames[0].elements[0];
        var overElement = timeline.layers[overLayerIndex].frames[0].elements[0];
        if (Math.abs(overElement.x - underElement.x) > 0.5 || Math.abs(overElement.y - underElement.y) > 0.5 ||
            underElement.libraryItem.name !== "mc_one" || overElement.libraryItem.name !== "mc_blue") {
            throw new Error("Overlap placement readback differs: " + (overElement.x - underElement.x) + "," +
                (overElement.y - underElement.y) + " " + underElement.libraryItem.name + "," +
                overElement.libraryItem.name);
        }
        // The top clip is scaled to cover the red one completely: the z-order result is then a solid
        // colour, and no colour boundary inside the shape can differ by anti-aliasing alone.
        overElement.scaleX = 2;
        overElement.scaleY = 2;
        if (Math.abs(overElement.scaleX - 2) > 0.001 || Math.abs(overElement.scaleY - 2) > 0.001) {
            throw new Error("Overlap scale readback differs: " + overElement.scaleX + "/" + overElement.scaleY);
        }
        // A keyframe that only moves one instance: a published clip keeps playing through it, so the
        // export must continue the playhead instead of restarting it.
        place("mc_loop", "mc_layer_move", 300, 300, 0);
        var moveLayer = stageLayerIndex("mc_layer_move");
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
        // A MovieClip instance exposes no inner-frame readback (firstFrame and loop are undefined), so
        // the exporter cannot tell a moved clip's continued playhead from a fresh placement at a keyframe.
        timeline.currentFrame = 3;
        var movedBefore = timeline.layers[moveLayer].frames[3].elements[0].firstFrame;
        timeline.currentFrame = 4;
        var movedAfter = timeline.layers[moveLayer].frames[4].elements[0].firstFrame;
        if (movedBefore !== undefined || movedAfter !== undefined) {
            throw new Error("MovieClip firstFrame readback appeared: " + movedBefore + "," + movedAfter);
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
 * @param expectedSize Expected canvas size, defaulting to the main MovieClip fixture's stage.
 * @returns Captured PNG paths and the canvas size.
 */
async function capturePublishedFrames(
    htmlPath,
    outputDir,
    browserPath,
    expectedSize = { width: MOVIECLIP_WIDTH, height: MOVIECLIP_HEIGHT },
) {
    const createjs = await readCreatejsSource();
    const framesDir = join(outputDir, "published-png");
    await mkdir(framesDir, { recursive: true });
    const html = await readFile(htmlPath, "utf8");
    assert.match(html, /canvas/, "published HTML has no canvas container");
    let browser;
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: expectedSize.width, height: expectedSize.height },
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
        assert.deepEqual(size, expectedSize, "published Canvas size differs from the fixture");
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
 * Builds the two known-divergence fixtures in the open HTML5 Canvas document: a MovieClip nested in
 * a one-frame Graphic, and a clip re-created on a keyframe after a blank keyframe (no visible gap).
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Tab-delimited readback of the authored frame and firstFrame values.
 */
async function createMovieClipEdgeFixture(runValue, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected MovieClip edges document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${MOVIECLIP_WIDTH};
            doc.height = ${EDGE_HEIGHT};
            doc.frameRate = ${MOVIECLIP_FRAME_RATE};
            fill.style = "solid";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            var palette = ["#FF0000", "#00AA00", "#0000FF", "#FF00FF", "#008080"];
            if (!doc.library.addNewItem("movie clip", "edge_mc")) throw new Error("Could not create edge_mc");
            doc.library.editItem("edge_mc");
            var inner = doc.getTimeline();
            for (var key = 1; key < 5; key++) { inner.currentLayer = 0; inner.insertKeyframe(key); }
            for (var frame = 0; frame < 5; frame++) {
                inner.currentFrame = frame;
                fill.color = palette[frame % palette.length];
                doc.setCustomFill(fill);
                doc.addNewRectangle({left: frame * 20, top: 0, right: frame * 20 + 20, bottom: 20}, 0, false, true);
            }
            if (inner.frameCount !== 5) throw new Error("edge_mc timeline is " + inner.frameCount + " frames");
            doc.exitEditMode();
            // A one-frame Graphic holding the clip: an enclosing definition's own frames are what a
            // fold can bake, so this is the case a published movie advances and a static precomp cannot.
            if (!doc.library.addNewItem("graphic", "edge_nest")) throw new Error("Could not create edge_nest");
            doc.library.editItem("edge_nest");
            if (!doc.library.addItemToDocument({x: 30, y: 10}, "edge_mc")) throw new Error("Could not nest edge_mc");
            var nestTimeline = doc.getTimeline();
            if (nestTimeline.frameCount !== 1) throw new Error("edge_nest is " + nestTimeline.frameCount + " frames");
            var nestClip = nestTimeline.layers[0].frames[0].elements[0];
            if (!nestClip || nestClip.libraryItem.name !== "edge_mc") {
                throw new Error("edge_nest content readback differs");
            }
            doc.exitEditMode();
            // A three-frame Graphic holding the clip only on its first frame, so the enclosing
            // definition can sit on a blank frame when the clip first appears.
            if (!doc.library.addNewItem("graphic", "edge_nest_loop")) {
                throw new Error("Could not create edge_nest_loop");
            }
            doc.library.editItem("edge_nest_loop");
            if (!doc.library.addItemToDocument({x: 30, y: 10}, "edge_mc")) {
                throw new Error("Could not nest edge_mc in edge_nest_loop");
            }
            var loopNestTimeline = doc.getTimeline();
            loopNestTimeline.insertFrames(2, false, 0);
            loopNestTimeline.insertBlankKeyframe(1);
            if (loopNestTimeline.frameCount !== 3) {
                throw new Error("edge_nest_loop is " + loopNestTimeline.frameCount + " frames");
            }
            if (loopNestTimeline.layers[0].frames[1].elements.length ||
                loopNestTimeline.layers[0].frames[2].elements.length) {
                throw new Error("edge_nest_loop must hold the clip only on local frame 0");
            }
            doc.exitEditMode();
            // A Graphic whose own tween moves the clip: the hoisted rows must follow the animated ancestor
            // pose on every frame, which also proves the walk reads the baked definition frames.
            if (!doc.library.addNewItem("graphic", "edge_anim")) throw new Error("Could not create edge_anim");
            doc.library.editItem("edge_anim");
            var animTimeline = doc.getTimeline();
            animTimeline.insertFrames(2, false, 0);
            animTimeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 30, y: 10}, "edge_mc")) {
                throw new Error("Could not nest edge_mc in edge_anim");
            }
            animTimeline.currentFrame = 2;
            animTimeline.insertKeyframe(2);
            var animElement = animTimeline.layers[0].frames[2].elements[0];
            var animFrom = animElement.x;
            animElement.x = animFrom + 60;
            if (Math.abs(animElement.x - (animFrom + 60)) > 0.5) {
                throw new Error("edge_anim move readback differs: " + animElement.x);
            }
            animTimeline.currentLayer = 0;
            animTimeline.createMotionTween(0, 2);
            if (animTimeline.layers[0].frames[0].tweenType !== "motion" ||
                animTimeline.layers[0].frames[1].tweenType !== "motion") {
                throw new Error("edge_anim tween readback differs: " + animTimeline.layers[0].frames[0].tweenType);
            }
            var animFrameCount = animTimeline.frameCount;
            doc.exitEditMode();
            var timeline = doc.getTimeline();
            /** Finds a stage layer by name: a layer added above the current layer shifts earlier indices.
             * @param layerName Stage layer name.
             * @returns The layer's index, or -1.
             */
            function stageLayerIndex(layerName) {
                var current = doc.getTimeline();
                for (var index = 0; index < current.layers.length; index++) {
                    if (current.layers[index].name === layerName) return index;
                }
                return -1;
            }
            var nestLayer = timeline.addNewLayer("edge_nest_layer", "normal", true);
            timeline.currentLayer = nestLayer;
            var nestFrames = timeline.layers[nestLayer].frames.length;
            if (nestFrames < ${MOVIECLIP_FRAME_COUNT}) {
                timeline.insertFrames(${MOVIECLIP_FRAME_COUNT} - nestFrames, false, 0);
            }
            timeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 80, y: 40}, "edge_nest")) throw new Error("Could not place edge_nest");
            // Playhead-origin probes (ticket 01): the same one-frame Graphic exposed from stage frame 4,
            // and a clip inside a three-frame Graphic whose own playhead starts at local frame 2.
            var lateLayer = timeline.addNewLayer("edge_nest_late_layer", "normal", true);
            timeline.currentLayer = lateLayer;
            var lateFrames = timeline.layers[lateLayer].frames.length;
            if (lateFrames < ${MOVIECLIP_FRAME_COUNT}) {
                timeline.insertFrames(${MOVIECLIP_FRAME_COUNT} - lateFrames, false, 0);
            }
            timeline.insertBlankKeyframe(4);
            timeline.currentFrame = 4;
            if (!doc.library.addItemToDocument({x: 80, y: 210}, "edge_nest")) {
                throw new Error("Could not place late edge_nest");
            }
            var loopLayer = timeline.addNewLayer("edge_nest_loop_layer", "normal", true);
            timeline.currentLayer = loopLayer;
            var loopFrames = timeline.layers[loopLayer].frames.length;
            if (loopFrames < ${MOVIECLIP_FRAME_COUNT}) {
                timeline.insertFrames(${MOVIECLIP_FRAME_COUNT} - loopFrames, false, 0);
            }
            timeline.insertBlankKeyframe(4);
            timeline.currentFrame = 4;
            if (!doc.library.addItemToDocument({x: 80, y: 290}, "edge_nest_loop")) {
                throw new Error("Could not place edge_nest_loop");
            }
            var loopElement = timeline.layers[stageLayerIndex("edge_nest_loop_layer")].frames[4].elements[0];
            loopElement.firstFrame = 2;
            if (loopElement.firstFrame !== 2 || loopElement.libraryItem.timeline.frameCount !== 3) {
                throw new Error("edge_nest_loop playback readback differs: " + loopElement.firstFrame + "/" +
                    (loopElement.libraryItem.timeline && loopElement.libraryItem.timeline.frameCount));
            }
            var animLayer = timeline.addNewLayer("edge_nest_anim_layer", "normal", true);
            timeline.currentLayer = animLayer;
            var animLayerFrames = timeline.layers[animLayer].frames.length;
            if (animLayerFrames < ${MOVIECLIP_FRAME_COUNT}) {
                timeline.insertFrames(${MOVIECLIP_FRAME_COUNT} - animLayerFrames, false, 0);
            }
            timeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 80, y: 420}, "edge_anim")) {
                throw new Error("Could not place edge_anim");
            }
            var animPlaced = timeline.layers[stageLayerIndex("edge_nest_anim_layer")].frames[0].elements[0];
            if (!animPlaced || animPlaced.libraryItem.name !== "edge_anim" ||
                animPlaced.libraryItem.timeline.frameCount !== 3) {
                throw new Error("edge_anim placement readback differs");
            }
            // An ancestor Graphic moved on a stage keyframe: the published clip keeps its playhead through
            // the move, so the hoisted runs must continue it instead of restarting at the new pose.
            var moveLayer = timeline.addNewLayer("edge_nest_move_layer", "normal", true);
            timeline.currentLayer = moveLayer;
            var moveFrames = timeline.layers[moveLayer].frames.length;
            if (moveFrames < ${MOVIECLIP_FRAME_COUNT}) {
                timeline.insertFrames(${MOVIECLIP_FRAME_COUNT} - moveFrames, false, 0);
            }
            timeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 80, y: 360}, "edge_nest")) {
                throw new Error("Could not place moved edge_nest");
            }
            timeline.currentLayer = moveLayer;
            timeline.currentFrame = 4;
            timeline.insertKeyframe(4);
            var movedIndex = stageLayerIndex("edge_nest_move_layer");
            var movedFrame = timeline.layers[movedIndex].frames[4];
            var movedElement = movedFrame && movedFrame.elements[0];
            if (!movedElement || movedFrame.startFrame !== 4 || movedElement.libraryItem.name !== "edge_nest") {
                throw new Error("Moved nested Graphic keyframe readback differs");
            }
            movedElement.x = movedElement.x + 100;
            if (Math.abs(movedElement.x - (timeline.layers[movedIndex].frames[0].elements[0].x + 100)) > 0.5) {
                throw new Error("Moved nested Graphic x readback differs: " + movedElement.x);
            }
            var lateIndex = stageLayerIndex("edge_nest_late_layer");
            timeline.currentFrame = 3;
            var lateBefore = timeline.layers[lateIndex].frames[3].elements;
            timeline.currentFrame = 4;
            var lateElement = timeline.layers[lateIndex].frames[4].elements[0];
            if (lateBefore.length || !lateElement || lateElement.libraryItem.name !== "edge_nest" ||
                timeline.layers[lateIndex].frames[4].startFrame !== 4) {
                throw new Error("Late nested exposure readback differs: " + lateBefore.length + "/" +
                    (lateElement && lateElement.libraryItem.name));
            }
            var recreateLayer = timeline.addNewLayer("edge_recreate_layer", "normal", true);
            timeline.currentLayer = recreateLayer;
            var recreateFrames = timeline.layers[recreateLayer].frames.length;
            if (recreateFrames < ${MOVIECLIP_FRAME_COUNT}) {
                timeline.insertFrames(${MOVIECLIP_FRAME_COUNT} - recreateFrames, false, 0);
            }
            timeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 80, y: 120}, "edge_mc")) throw new Error("Could not place edge_mc");
            // A blank keyframe holding a fresh placement on the same frame leaves no visible gap; a
            // MovieClip exposes no firstFrame/loop readback, so the export cannot tell it from a move.
            timeline.currentLayer = recreateLayer;
            timeline.currentFrame = 4;
            timeline.insertBlankKeyframe(4);
            if (!doc.library.addItemToDocument({x: 80, y: 120}, "edge_mc")) {
                throw new Error("Could not re-place edge_mc");
            }
            timeline.currentFrame = 3;
            var oldFrame = timeline.layers[recreateLayer].frames[3], oldElement = oldFrame && oldFrame.elements[0];
            timeline.currentFrame = 4;
            var newFrame = timeline.layers[recreateLayer].frames[4], newElement = newFrame && newFrame.elements[0];
            if (!oldElement || oldElement.libraryItem.name !== "edge_mc" || oldFrame.startFrame !== 0) {
                throw new Error("Re-created clip has no continuous exposure before its keyframe");
            }
            if (!newElement || newElement.libraryItem.name !== "edge_mc" || newFrame.startFrame !== 4) {
                throw new Error("Re-created clip keyframe readback differs");
            }
            // A MovieClip exposes no inner-frame readback at all, so a fresh placement and a continued
            // playhead read the same (undefined); only the published movie shows the difference.
            if (oldElement.firstFrame !== undefined || newElement.firstFrame !== undefined ||
                oldElement.loop !== undefined || newElement.loop !== undefined) {
                throw new Error("MovieClip playback readback appeared: " + oldElement.firstFrame + "/" +
                    newElement.firstFrame + " loop " + oldElement.loop);
            }
            timeline.currentFrame = 0;
            var stageFrames = 0;
            for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
                if (timeline.layers[layerIndex].frames.length > stageFrames) {
                    stageFrames = timeline.layers[layerIndex].frames.length;
                }
            }
            if (stageFrames !== ${MOVIECLIP_FRAME_COUNT}) {
                throw new Error("MovieClip edges timeline is " + stageFrames + " frames");
            }
            return [nestTimeline.frameCount, String(oldElement.firstFrame), String(newElement.firstFrame),
                String(loopNestTimeline.frameCount), String(loopElement.firstFrame), String(animFrameCount)].join("\\t");
        } finally {
            fill.style = originalFillStyle;
            fill.color = originalFillColor;
            stroke.style = originalStrokeStyle;
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
        }
    })()`;
    return String(await runValue(code, "create MovieClip edge fixtures"));
}

/**
 * Measures one band's dark-ink coverage and centroid, using the darkest channel so red, green and
 * blue frames all read as ink (measureInk in the tween runner weights the red channel only).
 * @param png Decoded image.
 * @param top First row of the band.
 * @param bottom Row after the band.
 * @returns Coverage area in pixels and the centroid x, or a null centroid for an empty band.
 */
export function measureBand(png, top, bottom) {
    let area = 0;
    let sumX = 0;
    for (let y = top; y < bottom; y++) {
        for (let x = 0; x < png.width; x++) {
            const offset = (y * png.width + x) * 4;
            const alpha = png.data[offset + 3] / 255;
            const darkest = Math.min(png.data[offset], png.data[offset + 1], png.data[offset + 2]);
            const ink = 1 - (darkest * alpha + 255 * (1 - alpha)) / 255;
            area += ink;
            sumX += ink * (x + 0.5);
        }
    }
    return { area, cx: area > 0 ? sumX / area : null };
}

// Horizontal bands (row ranges) that hold each edges fixture case. `late` exposes the one-frame
// Graphic from stage frame 4, and `loop` holds the clip inside a three-frame Graphic whose own
// playhead starts at local frame 2: both probe where a nested clip's playhead begins (ticket 01).
// `move` moves the ancestor Graphic on a stage keyframe, which probes whether the playhead continues,
// and `anim` holds the clip in a Graphic whose own tween moves it every frame.
const EDGE_BANDS = {
    nested: { top: 25, bottom: 55 },
    recreate: { top: 105, bottom: 135 },
    late: { top: 195, bottom: 225 },
    loop: { top: 275, bottom: 305 },
    move: { top: 345, bottom: 375 },
    anim: { top: 405, bottom: 435 },
};

// The clip draws one 20 px rectangle per inner frame, so consecutive inner frames shift the centroid.
const EDGE_INNER_PITCH = 20;

/**
 * Exports the MovieClip edge fixtures and checks each against its published capture: the hoisted
 * nested clips match the published movie (including their playhead origin, ticket 01), and the
 * re-created clip keeps its playhead exactly as the export does.
 * @param options Document, tools and evidence paths for the comparison.
 * @param options.document Disposable Canvas document name and path URI.
 * @param options.outputDir Evidence directory for this comparison.
 * @param options.browserMetadata Player bytes, checksum and browser path.
 * @param options.runValue Runs JSFL and returns its result.
 * @param options.runExportLottie Calls export_lottie through the live entrance.
 * @param options.requireToolSuccess Asserts a successful tool response.
 * @param options.publishDocument Publishes the open document.
 * @param options.logPath Run log path.
 * @returns Readback rows, per-frame band centroids, the playhead-origin readings and the published HTML path.
 */
export async function runMovieClipEdgeComparison(options) {
    const { document, outputDir, browserMetadata, runValue, runExportLottie, requireToolSuccess, publishDocument } =
        options;
    const readback = await createMovieClipEdgeFixture(runValue, document.pathURI);
    // The animated ancestor's tween makes the export require a saved document; save the disposable
    // fixture (the publish output is already written) before exporting it.
    const saved = await runValue(
        `(function () {
            var doc = fl.getDocumentDOM();
            if (!doc || doc.pathURI !== ${JSON.stringify(document.pathURI)}) throw new Error("Unexpected MovieClip edges document");
            if (fl.saveDocument(doc) !== true) throw new Error("fl.saveDocument returned false");
            return doc.isModified();
        })()`,
        "save MovieClip edges fixture",
    );
    assert.equal(saved, false, "saved MovieClip edges fixture is no longer modified");
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas edges movie",
    );
    assert.equal(published.ok, true, "Canvas edges publish did not report ok:true");
    const stem = (document.pathURI.split("/").at(-1) ?? "").replace(/\.fla$/i, "");
    const htmlPath = join(outputDir, `${stem}.html`);
    assert.ok((await stat(htmlPath).catch(() => null))?.isFile(), `publish wrote no HTML beside the FLA: ${htmlPath}`);
    const lottieDir = join(outputDir, "lottie");
    await mkdir(lottieDir, { recursive: true });
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir }),
        "export_lottie MovieClip edges",
    );
    assert.equal(exported.frameCount, MOVIECLIP_FRAME_COUNT);
    const animation = JSON.parse(await readFile(exported.path, "utf8"));
    const capture = await capturePublishedFrames(htmlPath, outputDir, browserMetadata.browserPath, {
        width: MOVIECLIP_WIDTH,
        height: EDGE_HEIGHT,
    });
    const bands = Object.fromEntries(Object.keys(EDGE_BANDS).map((name) => [name, { published: [], lottie: [] }]));
    await withLottiePlayer(animation, browserMetadata.playerBytes, browserMetadata.browserPath, async (page) => {
        for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
            const rendered = await renderLottieFrame(page, frame);
            await writeFile(
                join(outputDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`),
                PNG.sync.write(rendered),
            );
            const expected = PNG.sync.read(await readFile(capture.framePaths[frame]));
            for (const [name, band] of Object.entries(EDGE_BANDS)) {
                bands[name].published.push(measureBand(expected, band.top, band.bottom));
                bands[name].lottie.push(measureBand(rendered, band.top, band.bottom));
            }
        }
    });
    /** Measures the horizontal spread of one band's centroids.
     * @param measurements Band measurements in frame order.
     * @param name Band name for the failure message.
     * @returns Difference between the largest and smallest centroid.
     */
    const spread = (measurements, name) => {
        const centers = measurements.map(({ area, cx }) => {
            assert.ok(area > 100, `${name} band has no ink on a compared frame`);
            return cx;
        });
        return Math.max(...centers) - Math.min(...centers);
    };
    /** Compares one pair of centroids within the capture's one-pixel roundoff.
     * @param left First centroid.
     * @param right Second centroid.
     * @param message Failure message.
     * @returns Nothing.
     */
    const sameCenter = (left, right, message) => {
        assert.ok(Math.abs(left - right) <= 0.5, `${message}: ${left} vs ${right}`);
    };
    // Nested: the published clip advances through its five inner frames and the hoisted row follows it.
    sameCenter(
        bands.nested.published[0].cx,
        bands.nested.lottie[0].cx,
        "nested clip frame 0 must draw the same inner frame in the published movie and the export",
    );
    assert.ok(spread(bands.nested.published, "nested published") >= 30, "published nested clip advances");
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.nested.published[frame].cx,
            bands.nested.lottie[frame].cx,
            `nested clip frame ${frame} must match the published movie`,
        );
    }
    // Re-created: the published movie keeps the clip's playhead across the keyframe, exactly as the
    // export does, so every compared frame matches.
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.recreate.published[frame].cx,
            bands.recreate.lottie[frame].cx,
            `re-created clip frame ${frame} must match the published movie`,
        );
    }
    /**
     * Finds the first stage frame a band shows its clip, asserting the frames before it stay empty.
     * @param measurements Band measurements in frame order.
     * @param name Band name for the failure message.
     * @returns The first visible stage frame.
     */
    const firstVisible = (measurements, name) => {
        const index = measurements.findIndex(({ area }) => area > 100);
        assert.notEqual(index, -1, `${name} band never shows its clip`);
        for (let before = 0; before < index; before++) {
            assert.ok(measurements[before].area < 1, `${name} shows no clip before stage frame ${index}`);
        }
        return index;
    };
    // Playhead-origin probe (ticket 01): a nested clip exposed from stage frame 4 starts on that frame
    // at inner frame 0, not at the ancestor Graphic's own position, and the hoisted row follows it.
    const lateFirst = firstVisible(bands.late.published, "late nested");
    assert.equal(lateFirst, 4, "the nested clip first appears on its exposure start frame");
    const lateOrigin = bands.late.published[lateFirst].cx;
    for (let frame = lateFirst; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        const inner = (frame - lateFirst) % 5;
        sameCenter(
            bands.late.published[frame].cx,
            lateOrigin + inner * EDGE_INNER_PITCH,
            `late nested clip frame ${frame} must show inner frame ${inner}`,
        );
        sameCenter(
            bands.late.lottie[frame].cx,
            bands.late.published[frame].cx,
            `late nested clip frame ${frame} must match the published movie`,
        );
    }
    // An ancestor Graphic moved on a stage keyframe: the published clip keeps its playhead, so the
    // second pose's rows continue the same appearance instead of restarting it.
    const moveOrigin = bands.move.published[0].cx;
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        const shifted = frame >= 4 ? 100 : 0;
        const inner = frame % 5;
        sameCenter(
            bands.move.published[frame].cx,
            moveOrigin + shifted + inner * EDGE_INNER_PITCH,
            `moved nested clip frame ${frame} must show inner frame ${inner} after the ${shifted}px move`,
        );
        sameCenter(
            bands.move.lottie[frame].cx,
            bands.move.published[frame].cx,
            `moved nested clip frame ${frame} must match the published movie`,
        );
    }
    // An animated ancestor: the clip keeps its own playhead while the tween moves it, so the hoisted
    // pose on every frame must follow the published movie.
    assert.ok(spread(bands.anim.published, "anim published") >= 100, "the animated ancestor moves the clip");
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.anim.lottie[frame].cx,
            bands.anim.published[frame].cx,
            `animated ancestor frame ${frame} must match the published movie`,
        );
    }
    // A clip inside a three-frame Graphic whose own playhead starts at local frame 2 first appears on
    // the first stage frame where that definition's frame actually holds it (stage frame 5, not the
    // exposure start 4), and each separate appearance restarts at inner frame 0.
    const loopFirst = firstVisible(bands.loop.published, "loop nested");
    assert.equal(loopFirst, 5, "the nested clip first appears where its ancestor's frame holds it");
    const loopVisible = bands.loop.published
        .map(({ area }, frame) => (area > 100 ? frame : null))
        .filter((frame) => frame !== null);
    assert.deepEqual(loopVisible, [5, 8, 11], "the three-frame ancestor shows the clip on its local frame 0 only");
    const loopOrigin = bands.loop.published[loopFirst].cx;
    for (const frame of loopVisible) {
        sameCenter(
            bands.loop.published[frame].cx,
            loopOrigin,
            `loop nested clip frame ${frame} must restart at inner frame 0`,
        );
        sameCenter(
            bands.loop.lottie[frame].cx,
            loopOrigin,
            `the export draws inner frame 0 at loop nested frame ${frame}`,
        );
    }
    const summary = {
        readback,
        // Ticket 01 playhead-origin readings: the first stage frame each nested clip is visible, and
        // the inner frame it starts on there.
        origin: {
            late: { firstVisibleStageFrame: lateFirst, innerFrame: 0 },
            loop: {
                firstVisibleStageFrame: loopFirst,
                visibleStageFrames: loopVisible,
                innerFrameAtEachAppearance: 0,
            },
            move: { firstVisibleStageFrame: 0, movedAtStageFrame: 4, shiftPixels: 100 },
            anim: { ancestorTweenPixels: 60, ancestorFrames: 3 },
        },
        bands: Object.fromEntries(
            Object.entries(bands).map(([name, { published: expected, lottie }]) => [
                name,
                { published: expected.map(({ cx }) => cx), lottie: lottie.map(({ cx }) => cx) },
            ]),
        ),
    };
    await writeFile(join(outputDir, "edges-comparison.json"), `${JSON.stringify(summary, null, 2)}\n`);
    return { htmlPath, readback, bands: summary.bands, origin: summary.origin, animationPath: exported.path };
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
    // The added cases must exercise what the pixel comparison assumes: the wrap Graphic's and the
    // label jumps' playheads are visible in the exported time remaps.
    /**
     * Reads one layer's time-remap keys as local frame numbers.
     * @param layer Exported precomp layer, or undefined.
     * @returns Frame-pair keys, or null for a static remap.
     */
    const remapFrames = (layer) => {
        const keys = layer?.tm?.k;
        return Array.isArray(keys) ? keys.map(({ t, s }) => [t, Math.round(s[0] * MOVIECLIP_FRAME_RATE)]) : null;
    };
    const wrapLayer = animation.layers.find((layer) => layer.refId === "comp_g_wrap");
    assert.equal(wrapLayer?.ip, 8, "the partially exposed Graphic starts at stage frame 8");
    assert.deepEqual(
        remapFrames(wrapLayer),
        [
            [0, 0],
            [8, 0],
            [10, 2],
            [11, 0],
        ],
        "the partially exposed Graphic wraps from inner frame 2 back to 0",
    );
    assert.deepEqual(
        remapFrames(animation.layers.find((layer) => layer.refId === "comp_mc_goto_play"))?.slice(0, 4),
        [
            [0, 3],
            [1, 4],
            [2, 3],
            [3, 4],
        ],
        "gotoAndPlay(label) jumps to inner frame 3 and keeps playing",
    );
    // A held playhead exports as a static remap value, not a key list.
    const gotoStop = animation.layers.find((layer) => layer.refId === "comp_mc_goto_stop");
    assert.equal(
        Array.isArray(gotoStop?.tm?.k) ? null : Math.round(gotoStop?.tm?.k * MOVIECLIP_FRAME_RATE),
        3,
        "gotoAndStop(label) holds inner frame 3",
    );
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
