// The MovieClip edges fixture: a nested clip and a re-created clip in one Canvas document.
import {
    COLORED_CLIP_JS,
    CONTOUR_HELPERS_JS,
    EDGE_HEIGHT,
    MOVIECLIP_FRAME_COUNT,
    MOVIECLIP_FRAME_RATE,
    MOVIECLIP_WIDTH,
} from "./assertions-fixtures.mjs";

/**
 * Builds the two known-divergence fixtures in the open HTML5 Canvas document: a MovieClip nested in
 * a one-frame Graphic, and a clip re-created on a keyframe after a blank keyframe (no visible gap).
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns One tagged readback line per fixture fact (frame counts, scripts, loop modes, drawn rects).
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
${CONTOUR_HELPERS_JS}
            /** Finds a layer by name: a layer added above the current layer shifts earlier indices.
             * @param layerName Layer name.
             * @param targetTimeline Timeline to search, defaulting to the active document's.
             * @returns The layer's index, or -1.
             */
            function stageLayerIndex(layerName, targetTimeline) {
                var current = targetTimeline || doc.getTimeline();
                for (var index = 0; index < current.layers.length; index++) {
                    if (current.layers[index].name === layerName) return index;
                }
                return -1;
            }
${COLORED_CLIP_JS}
            // A five-frame clip for most probes; its drawn frames span 0..100 x 0..20.
            var edgeClipBounds = makeColoredClip("edge_mc", 5);
            if (!sameRect(edgeClipBounds, {left: 0, top: 0, right: 100, bottom: 20}, 0.01)) {
                throw new Error("edge_mc drawn bounds differ: " + [edgeClipBounds.left, edgeClipBounds.top, edgeClipBounds.right, edgeClipBounds.bottom].join(","));
            }
            // A seven-frame clip: probes playback past five inner frames under the published capture.
            makeColoredClip("edge_mc_long", 7);
            // A three-frame Graphic on its own Classic span: probes a Graphic's pre-range playhead in
            // the mid-appearance export (its tm must count the range offset once).
            makeColoredGraphic("edge_g_tween", 3);
            makeColoredGraphic("edge_g_rot", 3);
            // Two same-length clips swapped at a keyframe: probes whether the published playhead
            // continues or restarts when only the MovieClip item changes.
            makeColoredClip("edge_mc_walk", 3);
            makeColoredClip("edge_mc_run", 3, {paletteShift: 2});
            // A clip whose bare stop() publishes as window.stop: the Canvas movie keeps looping.
            makeColoredClip("edge_mc_bare", 3, {scriptFrame: 1, script: "stop();"});
            // A goto followed by stop(): the Canvas runtime's stop() only sets its paused flag, so the
            // published movie stops on the goto target while the export follows the AIR-measured goto
            // state. The probe clips below measure the Canvas script order live.
            makeColoredClip("edge_mc_goto", 3, {scriptFrame: 0, script: "this.gotoAndPlay(1); this.stop();"});
            // Off-canvas script probes: the published movie logs to window, so the order of a goto's target
            // script and the play state after gotoAndStop(n); play() are read without any drawing.
            makeColoredClip("edge_mc_order", 3, {
                scriptFrame: 0,
                script: '(window.__order = window.__order || []).push("S1"); this.gotoAndPlay(1); window.__order.push("S2");',
                script2Frame: 1,
                script2: 'window.__order.push("T");'
            });
            makeColoredClip("edge_mc_mirror", 3, {
                scriptFrame: 0,
                script: "this.gotoAndStop(1); this.play();",
                script2Frame: 2,
                script2: "window.__mirrorReached = (window.__mirrorReached || 0) + 1;"
            });
            // A mask layer over the clip: the exporter omits mask/masked layers, so this measures that
            // known limitation against the published movie instead of leaving it unverified.
            if (!doc.library.addNewItem("graphic", "edge_nest_mask")) throw new Error("Could not create edge_nest_mask");
            doc.library.editItem("edge_nest_mask");
            var maskTimeline = doc.getTimeline();
            maskTimeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 30, y: 10}, "edge_mc")) {
                throw new Error("Could not nest edge_mc in edge_nest_mask");
            }
            var maskClip = maskTimeline.layers[0].frames[0].elements[0];
            var maskRect = {
                left: maskClip.x,
                top: maskClip.y,
                right: maskClip.x + 20,
                bottom: maskClip.y + 20
            };
            var maskLayer = maskTimeline.addNewLayer("mask", "mask", true);
            maskTimeline.currentLayer = maskLayer;
            maskTimeline.currentFrame = 0;
            fill.color = "#000000";
            doc.setCustomFill(fill);
            doc.addNewRectangle(maskRect, 0, false, true);
            var maskElement = maskTimeline.layers[maskLayer].frames[0].elements[0];
            assertNoStroke("mask rect", maskElement);
            var maskBounds = shapeBounds("mask rect", maskElement);
            if (!sameRect(maskBounds, maskRect, 0.01)) {
                throw new Error("mask rect bounds differ: " + [maskBounds.left, maskBounds.top, maskBounds.right, maskBounds.bottom].join(","));
            }
            // The mask layer is inserted above the clip layer, which moves down one index. JSFL does not
            // mark the layer below as masked, so set and read that type back here.
            var maskedLayer = maskLayer === 0 ? 1 : 0;
            maskTimeline.layers[maskedLayer].layerType = "masked";
            var maskTypes = [maskTimeline.layers[maskLayer].layerType, maskTimeline.layers[maskedLayer].layerType];
            if (maskTypes[0] !== "mask" || maskTypes[1] !== "masked") {
                throw new Error("mask layer readback differs: " + maskTypes.join("/"));
            }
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
            // A one-frame overlay shape under/over the clip, so a z-order probe can tell which one wins.
            /** Creates a one-frame Graphic with the clip and a same-size overlay layer in front or behind.
             * @param name Library item name.
             * @param clipInFront Whether the clip sits on the front layer.
             * @returns Union of the overlay rect and the clip's transform point.
             */
            function makeZOrderGraphic(name, clipInFront) {
                if (!doc.library.addNewItem("graphic", name)) throw new Error("Could not create " + name);
                doc.library.editItem(name);
                var zTimeline = doc.getTimeline();
                zTimeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x: 30, y: 10}, "edge_mc")) {
                    throw new Error("Could not nest edge_mc in " + name);
                }
                var clipInstance = zTimeline.layers[0].frames[0].elements[0];
                if (!clipInstance || clipInstance.libraryItem.name !== "edge_mc") {
                    throw new Error(name + " clip placement readback differs");
                }
                // Cover exactly the clip's drawn extent, read from its definition and transform point.
                var clipX = clipInstance.x, clipY = clipInstance.y;
                var overlayRect = {
                    left: clipX + edgeClipBounds.left,
                    top: clipY + edgeClipBounds.top,
                    right: clipX + edgeClipBounds.right,
                    bottom: clipY + edgeClipBounds.bottom
                };
                zTimeline.addNewLayer("overlay", "normal", clipInFront ? false : true);
                zTimeline.currentLayer = stageLayerIndex("overlay", zTimeline);
                zTimeline.currentFrame = 0;
                fill.color = "#404040";
                doc.setCustomFill(fill);
                doc.addNewRectangle(overlayRect, 0, false, true);
                var overlayElement = zTimeline.layers[zTimeline.currentLayer].frames[0].elements[0];
                assertNoStroke(name + " overlay", overlayElement);
                var overlayBounds = shapeBounds(name + " overlay", overlayElement);
                if (!sameRect(overlayBounds, overlayRect, 0.01)) {
                    throw new Error(name + " overlay bounds differ: " + [overlayBounds.left, overlayBounds.top, overlayBounds.right, overlayBounds.bottom].join(","));
                }
                if (zTimeline.frameCount !== 1 || zTimeline.layers.length !== 2) {
                    throw new Error(name + " must be one frame with two layers: " + zTimeline.frameCount +
                        "/" + zTimeline.layers.length);
                }
                doc.exitEditMode();
                return {clipX: clipX, clipY: clipY, rect: overlayBounds};
            }
            var zFront = makeZOrderGraphic("edge_z_front", true);
            var zBack = makeZOrderGraphic("edge_z_back", false);
            // A three-frame Graphic holding the clip on every frame, so a play-once ancestor can stop on
            // its last frame while the clip is still visible.
            if (!doc.library.addNewItem("graphic", "edge_nest_once")) {
                throw new Error("Could not create edge_nest_once");
            }
            doc.library.editItem("edge_nest_once");
            var onceTimeline = doc.getTimeline();
            if (!doc.library.addItemToDocument({x: 30, y: 10}, "edge_mc")) {
                throw new Error("Could not nest edge_mc in edge_nest_once");
            }
            for (var onceKey = 1; onceKey < 3; onceKey++) {
                onceTimeline.currentFrame = onceKey;
                onceTimeline.insertKeyframe(onceKey);
            }
            var onceFrames = [];
            for (var onceFrame = 0; onceFrame < 3; onceFrame++) {
                var onceElement = onceTimeline.layers[0].frames[onceFrame];
                onceFrames.push(onceElement.startFrame + ":" +
                    (onceElement.elements.length ? onceElement.elements[0].libraryItem.name : "empty"));
            }
            if (onceTimeline.frameCount !== 3 || onceFrames.join(",") !== "0:edge_mc,1:edge_mc,2:edge_mc") {
                throw new Error("edge_nest_once readback differs: " + onceFrames.join(","));
            }
            doc.exitEditMode();
            var timeline = doc.getTimeline();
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
            // Z-order probes: the same overlay with the clip in front and behind it.
            /** Places one probe Graphic on its own layer and holds it through the range.
             * @param itemName Library item name.
             * @param layerName Stage layer name.
             * @param y Stage y of the symbol center.
             * @returns The placed instance at frame 0.
             */
            function placeProbe(itemName, layerName, y) {
                timeline = doc.getTimeline();
                var probeLayer = timeline.addNewLayer(layerName, "normal", true);
                timeline.currentLayer = probeLayer;
                var probeFrames = timeline.layers[probeLayer].frames.length;
                if (probeFrames < ${MOVIECLIP_FRAME_COUNT}) {
                    timeline.insertFrames(${MOVIECLIP_FRAME_COUNT} - probeFrames, false, 0);
                }
                timeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x: 80, y: y}, itemName)) {
                    throw new Error("Could not place " + itemName);
                }
                var probeIndex = stageLayerIndex(layerName);
                var placed = timeline.layers[probeIndex].frames[0].elements[0];
                if (!placed || placed.libraryItem.name !== itemName) {
                    throw new Error(itemName + " placement readback differs");
                }
                return { index: probeIndex, element: placed };
            }
            var zFrontProbe = placeProbe("edge_z_front", "edge_z_front_layer", 480);
            var zBackProbe = placeProbe("edge_z_back", "edge_z_back_layer", 540);
            // Both items must place the clip at the same origin and draw the same overlay rect.
            if (Math.abs(zFront.clipX - zBack.clipX) > 0.5 || Math.abs(zFront.clipY - zBack.clipY) > 0.5 ||
                !sameRect(zFront.rect, zBack.rect, 0.01)) {
                throw new Error("z-order overlay readback differs: " + [zFront.clipX, zFront.clipY, zFront.rect.left, zFront.rect.top,
                    zFront.rect.right, zFront.rect.bottom].join(",") + "/" + [zBack.clipX, zBack.clipY, zBack.rect.left,
                    zBack.rect.top, zBack.rect.right, zBack.rect.bottom].join(","));
            }
            var singleProbe = placeProbe("edge_nest", "edge_nest_single_layer", 600);
            singleProbe.element.loop = "single frame";
            if (singleProbe.element.loop !== "single frame") {
                throw new Error("single-frame loop readback differs: " + singleProbe.element.loop);
            }
            var onceProbe = placeProbe("edge_nest_once", "edge_nest_once_layer", 660);
            onceProbe.element.loop = "play once";
            if (onceProbe.element.loop !== "play once" || onceProbe.element.libraryItem.timeline.frameCount !== 3) {
                throw new Error("play-once loop readback differs: " + onceProbe.element.loop + "/" +
                    (onceProbe.element.libraryItem.timeline && onceProbe.element.libraryItem.timeline.frameCount));
            }
            // The clip sits under a mask layer, which the export omits with a mask diagnostic.
            var maskProbe = placeProbe("edge_nest_mask", "edge_nest_mask_layer", 900);
            if (maskProbe.element.libraryItem.timeline.layers[0].layerType !== "mask") {
                throw new Error("mask probe placement readback differs");
            }
            // The seven-frame clip advances and wraps past five inner frames in the published capture.
            var longProbe = placeProbe("edge_mc_long", "edge_mc_long_layer", 720);
            if (longProbe.element.libraryItem.timeline.frameCount !== 7) {
                throw new Error("edge_mc_long placement readback differs");
            }
            // A clip that vanishes at stage frame 4 keeps frames 0-3 and is blank from 4 on.
            var goneProbe = placeProbe("edge_mc", "edge_mc_gone_layer", 780);
            timeline.currentLayer = goneProbe.index;
            timeline.currentFrame = 4;
            timeline.insertBlankKeyframe(4);
            timeline.currentFrame = 3;
            var goneLast = timeline.layers[goneProbe.index].frames[3].elements[0];
            timeline.currentFrame = 4;
            var goneBlank = timeline.layers[goneProbe.index].frames[4];
            if (!goneLast || goneLast.libraryItem.name !== "edge_mc" || !goneBlank || goneBlank.elements.length ||
                goneBlank.startFrame !== 4) {
                throw new Error("vanishing clip exposure readback differs");
            }
            // A MovieClip item swapped for another MovieClip at a keyframe without a tween: the
            // published playhead either continues from the appearance start or restarts at the swap.
            var swapProbe = placeProbe("edge_mc_walk", "edge_mc_swap_layer", 1010);
            timeline.currentLayer = swapProbe.index;
            timeline.currentFrame = 4;
            timeline.insertKeyframe(4);
            doc.selectNone();
            doc.selection = [timeline.layers[swapProbe.index].frames[4].elements[0]];
            doc.swapElement("edge_mc_run");
            var swapFrames = timeline.layers[stageLayerIndex("edge_mc_swap_layer")].frames;
            var swapFrom = swapFrames[3].elements[0], swapTo = swapFrames[4].elements[0];
            if (!swapFrom || swapFrom.libraryItem.name !== "edge_mc_walk" || !swapTo ||
                swapTo.libraryItem.name !== "edge_mc_run" || swapFrames[4].startFrame !== 4 ||
                swapFrames[0].tweenType !== "none") {
                throw new Error("MovieClip swap readback differs: " + (swapFrom && swapFrom.libraryItem.name) + "/" +
                    (swapTo && swapTo.libraryItem.name) + "@" + swapFrames[4].startFrame + " " +
                    swapFrames[0].tweenType);
            }
            // A Graphic Classic span over 0-10: the mid-appearance export starts at 4 inside it, so
            // its row must count the range offset once from the span's start keyframe.
            var gsubProbe = placeProbe("edge_g_tween", "edge_g_tween_layer", 1090);
            timeline.currentLayer = gsubProbe.index;
            timeline.currentFrame = 10;
            timeline.insertKeyframe(10);
            var gsubFrames = timeline.layers[gsubProbe.index].frames;
            var gsubStart = gsubFrames[0].elements[0], gsubEnd = gsubFrames[10].elements[0];
            if (!gsubStart || !gsubEnd || gsubFrames[10].startFrame !== 10 ||
                gsubStart.libraryItem.name !== "edge_g_tween") {
                throw new Error("Graphic pre-range fixture keyframe readback differs: " +
                    (gsubStart && gsubStart.libraryItem.name) + "@" + gsubFrames[10].startFrame);
            }
            var gsubFrom = gsubStart.x;
            gsubEnd.x = gsubFrom + 150;
            if (Math.abs(gsubEnd.x - (gsubFrom + 150)) > 0.5) {
                throw new Error("Graphic pre-range fixture end x readback differs: " + gsubEnd.x);
            }
            timeline.currentLayer = gsubProbe.index;
            timeline.createMotionTween(0, 10);
            if (gsubFrames[0].tweenType !== "motion" ||
                gsubFrames[0].elements[0].libraryItem.name !== "edge_g_tween") {
                throw new Error("Graphic pre-range fixture tween readback differs: " + gsubFrames[0].tweenType);
            }
            // A rotating Graphic Classic span over 0-10: the mid-appearance export starts at 4 inside
            // it, so the rotated row must count the range offset once and keep the published rotation.
            var grotProbe = placeProbe("edge_g_rot", "edge_g_rot_layer", 1150);
            timeline.currentLayer = grotProbe.index;
            timeline.currentFrame = 10;
            timeline.insertKeyframe(10);
            var grotFrames = timeline.layers[grotProbe.index].frames;
            var grotStart = grotFrames[0].elements[0], grotEnd = grotFrames[10].elements[0];
            if (!grotStart || !grotEnd || grotFrames[10].startFrame !== 10 ||
                grotStart.libraryItem.name !== "edge_g_rot") {
                throw new Error("Rotating Graphic pre-range fixture keyframe readback differs: " +
                    (grotStart && grotStart.libraryItem.name) + "@" + grotFrames[10].startFrame);
            }
            grotEnd.rotation = 20;
            if (Math.abs(grotEnd.rotation - 20) > 0.01) {
                throw new Error("Rotating Graphic pre-range fixture rotation readback differs: " + grotEnd.rotation);
            }
            timeline.currentLayer = grotProbe.index;
            timeline.createMotionTween(0, 10);
            if (grotFrames[0].tweenType !== "motion" ||
                grotFrames[0].elements[0].libraryItem.name !== "edge_g_rot") {
                throw new Error("Rotating Graphic pre-range fixture tween readback differs: " + grotFrames[0].tweenType);
            }
            // The goto-then-stop clip: Canvas stops it, the export's AIR semantics keep the goto playing.
            var gotoProbe = placeProbe("edge_mc_goto", "edge_mc_goto_layer", 960);
            if (gotoProbe.element.libraryItem.timeline.frameCount !== 3) {
                throw new Error("edge_mc_goto placement readback differs");
            }
            placeProbe("edge_mc_order", "edge_mc_order_layer", 1500);
            placeProbe("edge_mc_mirror", "edge_mc_mirror_layer", 1560);
            // A clip with a bare stop() keeps looping in the published Canvas movie.
            var bareProbe = placeProbe("edge_mc_bare", "edge_mc_bare_layer", 840);
            if (bareProbe.element.libraryItem.timeline.layers[0].frames[1].actionScript !== "stop();" ||
                bareProbe.element.libraryItem.timeline.frameCount !== 3) {
                throw new Error("edge_mc_bare placement readback differs");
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
            // Tagged rows: the smoke records them as evidence; each line names the fixture fact it carries.
            return [
                "nest\\t" + nestTimeline.frameCount,
                "recreate\\t" + String(oldElement.firstFrame) + "," + String(newElement.firstFrame),
                "loopNest\\t" + String(loopNestTimeline.frameCount) + "," + String(loopElement.firstFrame),
                "anim\\t" + String(animFrameCount),
                "zfront\\t" + [zFront.clipX, zFront.clipY, zFront.rect.left, zFront.rect.right].join(","),
                "zback\\t" + [zBack.clipX, zBack.clipY, zBack.rect.left, zBack.rect.right].join(","),
                "once\\t" + onceFrames.join(","),
                "singleLoop\\t" + singleProbe.element.loop,
                "onceLoop\\t" + onceProbe.element.loop,
                "long\\t" + longProbe.element.libraryItem.timeline.frameCount,
                "gone\\t3:" + goneLast.libraryItem.name + ",4:" + goneBlank.elements.length,
                "bare\\t" + bareProbe.element.libraryItem.timeline.frameCount + "," +
                    bareProbe.element.libraryItem.timeline.layers[0].frames[1].actionScript,
                "goto\\t" + gotoProbe.element.libraryItem.timeline.frameCount + "," +
                    gotoProbe.element.libraryItem.timeline.layers[0].frames[0].actionScript,
                "mask\\t" + maskTypes.join(",") + "," + [maskRect.left, maskRect.top, maskRect.right, maskRect.bottom].join(","),
                "swap\\t" + [swapFrom.libraryItem.name, swapTo.libraryItem.name, swapFrames[4].startFrame,
                    swapFrames[0].tweenType].join(","),
                "gsub\\t" + [gsubStart.libraryItem.name, gsubFrames[0].tweenType, gsubFrames.length].join(","),
                "grot\\t" + [grotStart.libraryItem.name, grotFrames[0].tweenType, grotEnd.rotation,
                    grotFrames.length].join(",")
            ].join("\\n");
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

export { createMovieClipEdgeFixture };
