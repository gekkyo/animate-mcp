// Published-Canvas MovieClip capture and comparison for the Lottie smoke (not in CI).
// Renderer details and the capture method are recorded in docs/animate-quirks.md.
import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";

import { renderLottieFrame, withLottiePlayer } from "./lottie-render.mjs";
import { buildTweenRecord, measureInk } from "./lottie-tween-render.mjs";

export const MOVIECLIP_FRAME_COUNT = 12;
export const MOVIECLIP_FRAME_RATE = 24;
export const MOVIECLIP_WIDTH = 550;
export const MOVIECLIP_HEIGHT = 720;

// Bands the MovieClip-tween fixture adds below the original 400 px layout. Each band is measured from
// the published and rendered frames, so the band must stay clear of its neighbours.
export const MOVIECLIP_TWEEN_BANDS = [
    { name: "move", top: 390, bottom: 470, rotation: false },
    { name: "rotate", top: 478, bottom: 558, rotation: true },
    { name: "twospan", top: 566, bottom: 646, rotation: false },
    { name: "order", top: 650, bottom: 720, rotation: false, hidden: true },
];

// The behavior-switch fixture is its own Canvas document: its export starts at the switch frame, so
// a Graphic prefix before it is outside the range and must not be counted into the MovieClip.
export const SWITCH_FRAME_COUNT = 12;
export const SWITCH_WIDTH = 550;
export const SWITCH_HEIGHT = 270;
export const SWITCH_RANGE_START = 6; // 1-based first exported frame: zero-based 5, the switch
export const SWITCH_RANGE_END = SWITCH_FRAME_COUNT;
const SWITCH_BANDS = {
    swap: { top: 30, bottom: 90 },
    symbol: { top: 110, bottom: 170 },
    // A MovieClip item whose instance is written Graphic with single frame / firstFrame 1: does the
    // published movie honor that playback or the item's MovieClip?
    single: { top: 190, bottom: 250 },
};

// The edges fixture stacks one live probe band per case above the main fixture's frame, so its stage is
// taller; the bands themselves are listed where they are measured.
const EDGE_HEIGHT = 1240;

const CREATEJS_DEFAULT_PATH =
    "/Applications/Adobe Animate 2027/Adobe Animate 2027.app/Contents/Common/Configuration/Publish/Canvas/libs/1.0.0/createjs.min.js";

// Palette clip builders shared by both fixtures: every drawn frame is read back for stroke and bounds,
// so a clip's inner frame is readable from a pixel and a fixture never trusts the write alone.
const COLORED_CLIP_JS = `        /** Draws one distinct-colored 20 px rectangle per frame and reads each frame back.
         * @param name Library item name for failure messages.
         * @param inner Symbol timeline.
         * @param count Frame count.
         * @param paletteShift Palette offset for the first frame.
         * @param bar Draw a wide 40x14 black bar at a 12 px per-frame offset instead of a square: its
         *     rotation axis is readable and its dark ink is measurable in a pixel band.
         * @returns Union of the drawn frames' bounds.
         */
        function drawFrames(name, inner, count, paletteShift, bar) {
            var union = null;
            var width = bar ? 40 : 20, height = bar ? 14 : 20, pitch = bar ? 12 : 20;
            for (var key = 1; key < count; key++) { inner.currentLayer = 0; inner.insertKeyframe(key); }
            for (var frame = 0; frame < count; frame++) {
                inner.currentFrame = frame;
                fill.color = bar ? "#000000" : palette[(frame + paletteShift) % palette.length];
                doc.setCustomFill(fill);
                doc.addNewRectangle({left: frame * pitch, top: 0, right: frame * pitch + width, bottom: height},
                    0, false, true);
                var drawn = inner.layers[0].frames[frame].elements[0];
                assertNoStroke(name + " frame " + frame, drawn);
                var frameBounds = shapeBounds(name + " frame " + frame, drawn);
                if (!union) {
                    union = {left: frameBounds.left, top: frameBounds.top, right: frameBounds.right,
                        bottom: frameBounds.bottom};
                } else {
                    if (frameBounds.left < union.left) union.left = frameBounds.left;
                    if (frameBounds.top < union.top) union.top = frameBounds.top;
                    if (frameBounds.right > union.right) union.right = frameBounds.right;
                    if (frameBounds.bottom > union.bottom) union.bottom = frameBounds.bottom;
                }
            }
            if (inner.frameCount !== count) throw new Error(name + " timeline is " + inner.frameCount + " frames");
            return union;
        }
        /** Creates a MovieClip whose frames show distinct colors at distinct offsets.
         * @param name Library item name.
         * @param count Frame count.
         * @param extra Optional script frame and source, a second script frame and source, label frame,
         *     palette offset and a wide-bar drawing.
         * @returns Union of the drawn frames' bounds.
         */
        function makeColoredClip(name, count, extra) {
            extra = extra || {};
            if (!doc.library.addNewItem("movie clip", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            var bounds = drawFrames(name, inner, count, extra.paletteShift || 0, extra.bar === true);
            var scriptSlots = [[extra.scriptFrame, extra.script], [extra.script2Frame, extra.script2]];
            for (var slot = 0; slot < scriptSlots.length; slot++) {
                if (!(scriptSlots[slot][0] >= 0)) continue;
                var scriptKey = inner.layers[0].frames[scriptSlots[slot][0]];
                if (!scriptKey || scriptKey.startFrame !== scriptSlots[slot][0]) {
                    throw new Error(name + " script frame " + scriptSlots[slot][0] + " is not a keyframe");
                }
                scriptKey.actionScript = scriptSlots[slot][1];
                if (scriptKey.actionScript !== scriptSlots[slot][1]) throw new Error(name + " script readback differs");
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
            return bounds;
        }
        /** Creates one-frame MovieClip holding a solid rectangle, used as an unscaled overlay so z-order
         * edges stay crisp instead of anti-aliased by a large scale factor.
         * @param name Library item name.
         * @param width Drawn width.
         * @param height Drawn height.
         * @param color Solid fill color.
         * @returns Union of the drawn frame's bounds.
         */
        function makeRectClip(name, width, height, color) {
            if (!doc.library.addNewItem("movie clip", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            fill.color = color;
            doc.setCustomFill(fill);
            doc.addNewRectangle({left: 0, top: 0, right: width, bottom: height}, 0, false, true);
            var drawn = inner.layers[0].frames[0].elements[0];
            assertNoStroke(name, drawn);
            var bounds = shapeBounds(name, drawn);
            if (Math.abs(bounds.right - bounds.left - width) > 0.5 ||
                Math.abs(bounds.bottom - bounds.top - height) > 0.5) {
                throw new Error(name + " bounds differ: " + bounds.left + "," + bounds.top + "," +
                    bounds.right + "," + bounds.bottom);
            }
            if (inner.frameCount !== 1) throw new Error(name + " timeline is " + inner.frameCount + " frames");
            doc.exitEditMode();
            return bounds;
        }
        /** Creates a Graphic whose frames draw distinct colors at distinct offsets.
         * @param name Library item name.
         * @param count Frame count.
         * @returns Union of the drawn frames' bounds.
         */
        function makeColoredGraphic(name, count) {
            if (!doc.library.addNewItem("graphic", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var bounds = drawFrames(name, doc.getTimeline(), count, 0);
            doc.exitEditMode();
            return bounds;
        }
`;

// Half-edge walk shared by both fixtures: the stroke readback and the drawn-bounds checks use one
// traversal, so a fixture never proves one of them with its own copy of the walk.
const CONTOUR_HELPERS_JS = `        /** Visits every half-edge of one element's contours.
         * @param element Drawn shape element.
         * @param label Failure label.
         * @param visit Called with each half-edge.
         * @returns Nothing.
         */
        function walkContours(element, label, visit) {
            var rawShape = element && (element.contours ? element : element.shape);
            if (!rawShape) throw new Error(label + " drew no shape");
            for (var contourIndex = 0; contourIndex < rawShape.contours.length; contourIndex++) {
                var edge = rawShape.contours[contourIndex].getHalfEdge();
                var firstId = edge && edge.id;
                for (var step = 0; edge && step < 128; step++) {
                    visit(edge);
                    edge = edge.getNext();
                    if (edge && String(edge.id) === String(firstId)) break;
                }
            }
        }
        /** Asserts every edge of one element carries no stroke.
         * @param label Failure label.
         * @param element Drawn shape element.
         * @returns Nothing.
         */
        function assertNoStroke(label, element) {
            walkContours(element, label, function (edge) {
                var stroke = edge.getEdge().stroke;
                if (stroke && stroke.style !== "noStroke") throw new Error(label + " has a stroke: " + stroke.style);
            });
        }
        /** Tells whether two rects agree within a tolerance.
         * @param left First rect.
         * @param right Second rect.
         * @param tolerance Allowed absolute difference per edge.
         * @returns True when every edge matches.
         */
        function sameRect(left, right, tolerance) {
            return Math.abs(left.left - right.left) <= tolerance && Math.abs(left.top - right.top) <= tolerance &&
                Math.abs(left.right - right.right) <= tolerance && Math.abs(left.bottom - right.bottom) <= tolerance;
        }
        /** Reads one element's drawn bounds in symbol coordinates.
         * @param label Failure label.
         * @param element Drawn shape element.
         * @returns Bounds with left, top, right and bottom.
         */
        function shapeBounds(label, element) {
            var bounds = null;
            walkContours(element, label, function (edge) {
                var vertex = edge.getVertex();
                if (!bounds) {
                    bounds = {left: vertex.x, top: vertex.y, right: vertex.x, bottom: vertex.y};
                } else {
                    if (vertex.x < bounds.left) bounds.left = vertex.x;
                    if (vertex.y < bounds.top) bounds.top = vertex.y;
                    if (vertex.x > bounds.right) bounds.right = vertex.x;
                    if (vertex.y > bounds.bottom) bounds.bottom = vertex.y;
                }
            });
            return bounds;
        }
`;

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
${CONTOUR_HELPERS_JS}
${COLORED_CLIP_JS}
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
        /** Authors one Classic tween and asserts its keyframes and keyframe poses.
         * @param layerName Stage layer name.
         * @param keys Later keyframes, each with a frame and an x delta plus optional scale/rotation.
         * @param spans Start/end frame pairs in authoring order.
         * @returns Nothing.
         */
        function authorTween(layerName, keys, spans) {
            var index = stageLayerIndex(layerName);
            if (index < 0) throw new Error("Tween layer missing: " + layerName);
            var startElement = timeline.layers[index].frames[0].elements[0];
            var startX = startElement.x;
            for (var key = 0; key < keys.length; key++) {
                timeline.currentLayer = index;
                timeline.currentFrame = keys[key].frame;
                timeline.insertKeyframe(keys[key].frame);
                var keyElement = timeline.layers[index].frames[keys[key].frame].elements[0];
                keyElement.x = startX + keys[key].x;
                if (keys[key].scale) { keyElement.scaleX = keys[key].scale; keyElement.scaleY = keys[key].scale; }
                if (keys[key].rotation) keyElement.rotation = keys[key].rotation;
            }
            for (var span = 0; span < spans.length; span++) {
                timeline.currentLayer = index;
                timeline.createMotionTween(spans[span][0], spans[span][1]);
            }
            var frames = timeline.layers[index].frames;
            if (frames[0].tweenType !== "motion") throw new Error(layerName + " did not create a Classic tween");
            for (var check = 0; check < keys.length; check++) {
                var keyFrame = frames[keys[check].frame];
                if (!keyFrame || keyFrame.startFrame !== keys[check].frame) {
                    throw new Error(layerName + " keyframe " + keys[check].frame + " startFrame moved");
                }
                var endElement = keyFrame.elements[0];
                // A multi-frame clip's x readback follows the inner frame's bounds, so the authored
                // 200 px move reads back a few px short; the published capture is the pose reference.
                if (keys[check].x > 0 && endElement.x <= startX + keys[check].x / 2) {
                    throw new Error(layerName + " keyframe did not move: " + endElement.x);
                }
                // Authored-value readback, not the 1 % render tolerance: Animate stores scale exactly,
                // while rotation is compared at 0.01 deg for its coarser stored precision.
                if (keys[check].scale && Math.abs(endElement.scaleX - keys[check].scale) > 0.001) {
                    throw new Error(layerName + " keyframe scale readback differs: " + endElement.scaleX);
                }
                if (keys[check].rotation && Math.abs(endElement.rotation - keys[check].rotation) > 0.01) {
                    throw new Error(layerName + " keyframe rotation readback differs: " + endElement.rotation);
                }
            }
        }
        makeColoredClip("mc_loop", 3);
        makeColoredClip("mc_stop", 5, {scriptFrame: 2, script: "this.stop();"});
        makeColoredClip("mc_one", 1);
        // A blue one-frame clip that overlaps mc_one on a higher layer: z-order between instance rows.
        makeColoredClip("mc_blue", 1, {paletteShift: 2});
        // Label jumps: the published movie resolves the label, so the exported playhead must too.
        makeColoredClip("mc_goto_play", 5, {scriptFrame: 0, script: 'this.gotoAndPlay("mid");', labelFrame: 3});
        makeColoredClip("mc_goto_stop", 5, {scriptFrame: 0, script: 'this.gotoAndStop("mid");', labelFrame: 3});
        // A seven-frame wide-bar clip: the bar keeps a readable rotation axis, and seven inner frames
        // make a tween-keyframe restart (inner 0) differ from a continued playhead.
        makeColoredClip("mc_tween_move", 7, {bar: true});
        makeColoredClip("mc_tween_rotate", 7, {bar: true});
        makeColoredClip("mc_tween_twospan", 7, {bar: true});
        makeColoredClip("mc_tween_z", 7, {bar: true});
        // An unscaled wide block for the tween z-order probe: crisp edges in both renders.
        makeRectClip("mc_overlay", 400, 50, "#FF0000");
        // A partially exposed three-frame Graphic: stage frames 8-11 play inner 0,1,2 and wrap to 0.
        makeColoredGraphic("g_wrap", 3);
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
        // Three Classic tween shapes on the MovieClip: the bands below are measured against the
        // published capture, so a restart at a tween keyframe would move the measured ink.
        place("mc_tween_move", "mc_layer_tween_move", 150, 430, 0);
        place("mc_tween_rotate", "mc_layer_tween_rotate", 150, 520, 0);
        place("mc_tween_twospan", "mc_layer_tween_twospan", 150, 610, 0);
        // A tweened clip under a wide static overlay: the published movie keeps the authoring order,
        // so the export must draw the overlay in front on every frame.
        place("mc_tween_z", "mc_layer_tween_z_under", 150, 690, 0);
        place("mc_overlay", "mc_layer_tween_z_over", 280, 690, 0);
        authorTween("mc_layer_tween_move", [{frame: 10, x: 200, scale: 1.4}], [[0, 10]]);
        authorTween("mc_layer_tween_rotate", [{frame: 10, x: 200, rotation: 20}], [[0, 10]]);
        authorTween("mc_layer_tween_twospan", [{frame: 6, x: 100}, {frame: 10, x: 200}], [[0, 6], [6, 10]]);
        authorTween("mc_layer_tween_z_under", [{frame: 10, x: 200}], [[0, 10]]);
        // The overlay is wide and flat enough to cover the tweened clip's whole path, so the frame
        // comparison reads which row wins the z-order.
        var tweenOverIndex = stageLayerIndex("mc_layer_tween_z_over");
        var tweenUnderIndex = stageLayerIndex("mc_layer_tween_z_under");
        if (tweenOverIndex < 0 || tweenUnderIndex < 0 || tweenOverIndex !== tweenUnderIndex - 1) {
            throw new Error("Tween z-order layers differ: " + tweenOverIndex + "/" + tweenUnderIndex);
        }
        var tweenOverElement = timeline.layers[tweenOverIndex].frames[0].elements[0];
        if (tweenOverElement.libraryItem.name !== "mc_overlay") {
            throw new Error("Tween overlay item differs: " + tweenOverElement.libraryItem.name);
        }
        // The move band's playhead advances frame by frame; a static stage read would hold the start x.
        var tweenMoveFrames = timeline.layers[stageLayerIndex("mc_layer_tween_move")].frames;
        var tweenMoveStart = tweenMoveFrames[0].elements[0].x;
        for (var tweenFrame = 1; tweenFrame <= 10; tweenFrame++) {
            if (tweenMoveFrames[tweenFrame].elements[0].x < tweenMoveStart - 0.01) {
                throw new Error("Tween move band x is not monotonic at frame " + tweenFrame);
            }
        }
        // A MovieClip exposes no playhead readback on a tween keyframe either.
        if (tweenMoveFrames[10].elements[0].firstFrame !== undefined) {
            throw new Error("Tween MovieClip firstFrame readback appeared: " + tweenMoveFrames[10].elements[0].firstFrame);
        }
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
        if (underLayerIndex < 0 || overLayerIndex !== underLayerIndex - 1) {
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
    return String(await runValue(code, "create MovieClip fixture"));
}

/**
 * Creates the behavior-switch fixture: one stage slot whose Graphic prefix becomes a MovieClip at a
 * Classic tween keyframe, and one MovieClip whose per-frame `symbolType` is written to Graphic on the
 * prefix frames (the write's readback decides whether that authoring exists at all).
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Tagged readback rows for the switch and the symbolType write.
 */
async function createMovieClipSwitchFixture(runValue, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected MovieClip switch document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${SWITCH_WIDTH};
            doc.height = ${SWITCH_HEIGHT};
            doc.frameRate = ${MOVIECLIP_FRAME_RATE};
            fill.style = "solid";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            var palette = ["#FF0000", "#00AA00", "#0000FF", "#FF00FF", "#008080"];
${CONTOUR_HELPERS_JS}
${COLORED_CLIP_JS}
            /** Finds a layer by name: a layer added above the current layer shifts earlier indices.
             * @param layerName Layer name.
             * @returns The layer's index, or -1.
             */
            function stageLayerIndex(layerName) {
                var current = doc.getTimeline();
                for (var index = 0; index < current.layers.length; index++) {
                    if (current.layers[index].name === layerName) return index;
                }
                return -1;
            }
            /** Creates an empty stage layer held through the exported range.
             * @param layerName Stage layer name.
             * @returns The new layer index.
             */
            function stageLayer(layerName) {
                var timeline = doc.getTimeline();
                var layer = timeline.addNewLayer(layerName, "normal", true);
                timeline.currentLayer = layer;
                var layerFrames = timeline.layers[layer].frames.length;
                if (layerFrames < ${SWITCH_FRAME_COUNT}) {
                    timeline.insertFrames(${SWITCH_FRAME_COUNT} - layerFrames, false, 0);
                }
                timeline.currentFrame = 0;
                return layer;
            }
            /** Places one item on a new stage layer at frame 0.
             * @param itemName Library item name.
             * @param layerName Stage layer name.
             * @param x Stage x of the symbol center.
             * @param y Stage y of the symbol center.
             * @returns The layer index.
             */
            function place(itemName, layerName, x, y) {
                var layer = stageLayer(layerName);
                if (!doc.library.addItemToDocument({x: x, y: y}, itemName)) {
                    throw new Error("Could not place " + itemName);
                }
                return layer;
            }
            /** Adds the closing keyframe and the Classic tween for the switch span 5-11.
             * @param layerIndex Stage layer index.
             * @returns Nothing.
             */
            function authorSwitchSpan(layerIndex) {
                var timeline = doc.getTimeline();
                timeline.currentLayer = layerIndex;
                timeline.currentFrame = 11;
                timeline.insertKeyframe(11);
                var startElement = timeline.layers[layerIndex].frames[5].elements[0];
                var endElement = timeline.layers[layerIndex].frames[11].elements[0];
                endElement.x = startElement.x + 80;
                if (Math.abs(endElement.x - (startElement.x + 80)) > 0.5) {
                    throw new Error("Switch end keyframe x readback differs: " + endElement.x);
                }
                timeline.currentLayer = layerIndex;
                timeline.createMotionTween(5, 11);
                var frames = timeline.layers[layerIndex].frames;
                if (frames[5].tweenType !== "motion" || frames[11].tweenType !== "none") {
                    throw new Error("Switch span tween readback differs: " + frames[5].tweenType + "/" +
                        frames[11].tweenType);
                }
            }
            makeColoredClip("mc_switch", 3);
            makeColoredClip("mc_symbol", 3);
            makeColoredClip("mc_single", 3);
            makeColoredGraphic("g_switch", 3);
            // (a) A Graphic item on frames 0-4 becomes a MovieClip item at keyframe 5 and is tweened.
            var swapLayer = place("g_switch", "mc_layer_switch", 120, 60);
            var timeline = doc.getTimeline();
            timeline.currentLayer = swapLayer;
            timeline.currentFrame = 5;
            timeline.insertKeyframe(5);
            doc.selectNone();
            doc.selection = [timeline.layers[swapLayer].frames[5].elements[0]];
            doc.swapElement("mc_switch");
            var swapFrames = timeline.layers[stageLayerIndex("mc_layer_switch")].frames;
            var swapPrefix = swapFrames[4].elements[0];
            var swapClip = swapFrames[5].elements[0];
            if (!swapPrefix || swapPrefix.libraryItem.name !== "g_switch" || swapPrefix.symbolType !== "graphic" ||
                swapFrames[4].startFrame !== 0) {
                throw new Error("Switch Graphic prefix readback differs: " + (swapPrefix && swapPrefix.libraryItem.name) +
                    "/" + (swapPrefix && swapPrefix.symbolType) + "@" + (swapPrefix && swapFrames[4].startFrame));
            }
            // The item is the runtime behavior; element.symbolType can keep the old value right after
            // swapElement (measured), so the fixture asserts the item and records the stale field.
            if (!swapClip || swapClip.libraryItem.name !== "mc_switch" ||
                String(swapClip.libraryItem.itemType) !== "movie clip" || swapFrames[5].startFrame !== 5) {
                throw new Error("Switched MovieClip keyframe readback differs: " +
                    (swapClip && swapClip.libraryItem.name) + "/" +
                    (swapClip && swapClip.libraryItem.itemType) + "@" + (swapClip && swapFrames[5].startFrame));
            }
            authorSwitchSpan(swapLayer);
            swapFrames = timeline.layers[stageLayerIndex("mc_layer_switch")].frames;
            var swapClipTypeAfter = String(swapFrames[5].elements[0].symbolType);
            // (b) One item whose instance behavior changes Graphic -> MovieClip at the tween keyframe:
            // the prefix writes Graphic behavior and the keyframe returns the same item to MovieClip.
            var symbolLayer = place("mc_symbol", "mc_layer_switch_symbol", 380, 140);
            timeline = doc.getTimeline();
            timeline.currentLayer = symbolLayer;
            timeline.currentFrame = 0;
            var symbolFrames = timeline.layers[symbolLayer].frames;
            var symbolFirst = symbolFrames[0].elements[0];
            if (!symbolFirst || symbolFirst.libraryItem.name !== "mc_symbol") {
                throw new Error("Same-item switch prefix item differs: " + (symbolFirst && symbolFirst.libraryItem.name));
            }
            var symbolBefore = String(symbolFirst.symbolType);
            var symbolWriteError = "";
            try { symbolFirst.symbolType = "graphic"; } catch (error) { symbolWriteError = String(error); }
            var symbolAfter = String(symbolFirst.symbolType);
            if (symbolAfter !== "graphic") {
                throw new Error("Same-item Graphic behavior write was not accepted: " + symbolAfter + " " +
                    symbolWriteError);
            }
            timeline.currentFrame = 5;
            timeline.insertKeyframe(5);
            symbolFrames = timeline.layers[symbolLayer].frames;
            var symbolKey = symbolFrames[5].elements[0];
            if (!symbolKey || symbolKey.libraryItem.name !== "mc_symbol") {
                throw new Error("Same-item switch keyframe item differs: " + (symbolKey && symbolKey.libraryItem.name));
            }
            if (String(symbolKey.symbolType) !== "movie clip") {
                try { symbolKey.symbolType = "movie clip"; } catch (error) {
                    symbolWriteError = symbolWriteError + "|" + String(error);
                }
            }
            var symbolKeyType = String(symbolKey.symbolType);
            if (symbolKeyType !== "movie clip") {
                throw new Error("Same-item MovieClip behavior write was not accepted: " + symbolKeyType + " " +
                    symbolWriteError);
            }
            authorSwitchSpan(symbolLayer);
            // (c) A MovieClip item whose instance is written Graphic with single frame / firstFrame 1:
            // the published prefix shows whether that playback applies to the item's MovieClip.
            var singleLayer = place("mc_single", "mc_layer_switch_single", 120, 220, 0);
            timeline = doc.getTimeline();
            timeline.currentLayer = singleLayer;
            timeline.currentFrame = 0;
            var singleElement = timeline.layers[singleLayer].frames[0].elements[0];
            if (!singleElement || singleElement.libraryItem.name !== "mc_single") {
                throw new Error("Single-behavior band item differs: " + (singleElement && singleElement.libraryItem.name));
            }
            var singleWriteError = "";
            try { singleElement.symbolType = "graphic"; } catch (error) {
                singleWriteError = singleWriteError + "symbolType:" + String(error) + ";";
            }
            try { singleElement.loop = "single frame"; } catch (error) {
                singleWriteError = singleWriteError + "loop:" + String(error) + ";";
            }
            try { singleElement.firstFrame = 1; } catch (error) {
                singleWriteError = singleWriteError + "firstFrame:" + String(error) + ";";
            }
            var singleBefore = {
                symbolType: String(singleElement.symbolType),
                loop: String(singleElement.loop),
                firstFrame: String(singleElement.firstFrame)
            };
            if (singleBefore.symbolType !== "graphic") {
                throw new Error("Single-behavior Graphic write was not accepted: " + singleBefore.symbolType);
            }
            timeline.currentFrame = 5;
            timeline.insertKeyframe(5);
            var singleKey = timeline.layers[singleLayer].frames[5].elements[0];
            try { singleKey.symbolType = "movie clip"; } catch (error) {
                singleWriteError = singleWriteError + "key:" + String(error) + ";";
            }
            if (String(singleKey.symbolType) !== "movie clip") {
                throw new Error("Single-behavior keyframe MovieClip write was not accepted: " + singleKey.symbolType);
            }
            timeline.currentFrame = 0;
            symbolFrames = timeline.layers[stageLayerIndex("mc_layer_switch_symbol")].frames;
            var symbolPrefixType = String(symbolFrames[4].elements[0].symbolType);
            if (symbolPrefixType !== "graphic" || symbolFrames[0].startFrame !== 0 || symbolFrames[5].startFrame !== 5 ||
                symbolFrames[5].tweenType !== "motion") {
                throw new Error("Same-item switch frames differ: " + symbolPrefixType + "@" +
                    symbolFrames[0].startFrame + "/" + symbolFrames[5].startFrame + " " + symbolFrames[5].tweenType);
            }
            var timelineFrames = timeline.frameCount;
            if (timelineFrames !== ${SWITCH_FRAME_COUNT}) {
                throw new Error("Switch fixture timeline is " + timelineFrames + " frames");
            }
            return [
                "swap\\t" + [swapPrefix.libraryItem.name, swapPrefix.symbolType, swapClip.libraryItem.name,
                    String(swapClip.libraryItem.itemType), swapClipTypeAfter, swapFrames[5].startFrame,
                    swapFrames[5].tweenType, String(swapClip.firstFrame), String(swapClip.loop)].join(","),
                "symbol\\t" + [symbolFirst.libraryItem.name, symbolBefore, symbolAfter, symbolKeyType,
                    symbolPrefixType, symbolFrames[0].startFrame, symbolFrames[5].startFrame,
                    symbolFrames[5].tweenType].join(","),
                "single\\t" + ["mc_single", singleBefore.symbolType, singleBefore.loop, singleBefore.firstFrame,
                    singleWriteError].join(",")
            ].join("\\n");
        } finally {
            fill.style = originalFillStyle;
            fill.color = originalFillColor;
            stroke.style = originalStrokeStyle;
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
        }
    })()`;
    return String(await runValue(code, "create MovieClip switch fixture"));
}

/**
 * Creates a two-layer fixture for the MovieClip-tween size comparison: one eligible move+scale row,
 * and the same span with an unsupported rotation mode, which bakes. The baked twin keeps the same
 * clip and span length, so the two layer sizes are comparable.
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms the saved fixture.
 */
async function createMovieClipSizeFixture(runValue, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected MovieClip size document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.frameRate = ${MOVIECLIP_FRAME_RATE};
            fill.style = "solid";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            var palette = ["#FF0000", "#00AA00", "#0000FF", "#FF00FF", "#008080"];
${CONTOUR_HELPERS_JS}
${COLORED_CLIP_JS}
            makeColoredClip("mc_size", 7, {bar: true});
            var timeline = doc.getTimeline();
            /** Adds one empty ten-frame layer and returns its index.
             * @param name Stage layer name.
             * @returns The new layer index.
             */
            function addLayer(name) {
                timeline = doc.getTimeline();
                var index = timeline.addNewLayer(name, "normal", true);
                timeline.currentLayer = index;
                if (timeline.layers[index].frames.length < 11) {
                    timeline.insertFrames(11 - timeline.layers[index].frames.length, false, 0);
                }
                return index;
            }
            /** Places the clip and authors one 0-10 Classic move+scale span.
             * @param layerName Stage layer name.
             * @param endRotation Rotation to hold or ease at the end keyframe.
             * @param rotationMode Rotation mode to write on the start keyframe, if any.
             * @returns The authored layer index.
             */
            function authorLayer(layerName, endRotation, rotationMode) {
                var index = addLayer(layerName);
                timeline.currentLayer = index;
                timeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x: 120, y: 100}, "mc_size")) throw new Error("Place failed");
                var startEl = timeline.layers[index].frames[0].elements[0];
                var startX = startEl.x;
                timeline.currentLayer = index;
                timeline.currentFrame = 10;
                timeline.insertKeyframe(10);
                var endEl = timeline.layers[index].frames[10].elements[0];
                endEl.rotation = endRotation;
                endEl.x = startX + 200;
                endEl.scaleX = 1.4;
                endEl.scaleY = 1.4;
                timeline.currentLayer = index;
                timeline.createMotionTween(0, 10);
                var frames = timeline.layers[index].frames;
                if (frames[0].tweenType !== "motion") throw new Error(layerName + " did not create a Classic tween");
                if (frames[10].elements[0].x <= startX + 100) {
                    throw new Error(layerName + " end keyframe did not move: " + frames[10].elements[0].x);
                }
                if (Math.abs(frames[10].elements[0].scaleX - 1.4) > 0.01) {
                    throw new Error(layerName + " end scale readback differs: " + frames[10].elements[0].scaleX);
                }
                if (rotationMode) {
                    frames[0].motionTweenRotate = rotationMode;
                    if (frames[0].motionTweenRotate !== rotationMode) {
                        throw new Error(layerName + " rotation mode readback differs: " + frames[0].motionTweenRotate);
                    }
                }
                return index;
            }
            authorLayer("size_row", 0);
            authorLayer("size_baked", 20, "none");
            return true;
        } finally {
            fill.style = originalFillStyle;
            fill.color = originalFillColor;
            stroke.style = originalStrokeStyle;
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
        }
    })()`;
    assert.equal(await runValue(code, "create MovieClip tween size fixture"), true);
}

/**
 * Measures the MovieClip tween row against the same span baked by an unsupported rotation mode.
 * @param options Size comparison settings.
 * @param options.document Saved disposable AS3 document.
 * @param options.outputDir Evidence directory.
 * @param options.runValue Fixture JSFL runner.
 * @param options.runExportLottie Lottie tool handler.
 * @param options.requireToolSuccess MCP success assertion.
 * @returns Sizes of the row (asset plus layer) and the baked layer.
 */
export async function runMovieClipTweenSizeComparison({
    document,
    outputDir,
    runValue,
    runExportLottie,
    requireToolSuccess,
}) {
    await createMovieClipSizeFixture(runValue, document.pathURI);
    // The toolbar restore after authoring leaves the document marked modified; save it before export.
    assert.equal(
        await runValue(saveDocumentCode(document.pathURI, "size"), "save MovieClip size fixture"),
        false,
        "saved MovieClip size fixture is no longer modified",
    );
    const lottieDir = join(outputDir, "tween-size-lottie");
    await mkdir(lottieDir, { recursive: true });
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir }),
        "export_lottie MovieClip tween size fixture",
    );
    const animation = JSON.parse(await readFile(exported.path, "utf8"));
    /**
     * Lists one layer's diagnostics as kind:reason.
     * @param layerName Exported layer name.
     * @returns Diagnostic tokens for that layer.
     */
    const reasons = (layerName) =>
        exported.diagnostics.filter(({ layer }) => layer === layerName).map(({ kind, reason }) => `${kind}:${reason}`);
    assert.deepEqual(reasons("size_row"), [], "the eligible MovieClip tween exports no bake diagnostic");
    const bakedReasons = reasons("size_baked");
    assert.ok(
        bakedReasons.length > 0 && bakedReasons.every((reason) => reason === "tween-baked:rotation-mode"),
        `the rotation-mode twin bakes every span frame: ${bakedReasons.join(",")}`,
    );
    /**
     * Measures the JSON bytes of one set of root layers plus the shared clip asset.
     * @param layers Root layers to include.
     * @param withAsset Whether to include the MovieClip's shared asset.
     * @returns Serialized byte count.
     */
    const sizeOf = (layers, withAsset) =>
        Buffer.byteLength(
            JSON.stringify({
                layers,
                assets: withAsset ? animation.assets.filter(({ id }) => id === "comp_mc_size") : [],
            }),
        );
    const rowLayers = animation.layers.filter(({ refId }) => refId === "comp_mc_size");
    const bakedLayers = animation.layers.filter(({ refId }) => !refId);
    assert.equal(rowLayers.length, 1, "the eligible tween exports one instance row");
    assert.equal(bakedLayers.length, 1, "the rotation-mode twin exports one baked shape layer");
    const rowBytes = sizeOf(rowLayers, true);
    const bakedBytes = sizeOf(bakedLayers, false);
    const result = {
        frames: 11,
        rowBytes,
        bakedBytes,
        ratio: rowBytes / bakedBytes,
        rowLayers: rowLayers.length,
        bakedLayers: bakedLayers.length,
    };
    await writeFile(join(outputDir, "tween-size.json"), `${JSON.stringify(result, null, 2)}\n`);
    return result;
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
        const scriptLogs = await page.evaluate(() => ({
            order: globalThis.__order || [],
            mirrorReached: globalThis.__mirrorReached || 0,
        }));
        return { framePaths, size, scriptLogs };
    } finally {
        await browser?.close();
    }
}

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
                throw new Error("edge_mc drawn bounds differ: " + JSON.stringify(edgeClipBounds));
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
                throw new Error("mask rect bounds differ: " + JSON.stringify(maskBounds));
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
                    throw new Error(name + " overlay bounds differ: " + JSON.stringify(overlayBounds));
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
                throw new Error("z-order overlay readback differs: " + JSON.stringify(zFront) + "/" +
                    JSON.stringify(zBack));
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

/**
 * Measures the mean RGB colour of one rectangular region, composited over white.
 * @param png Decoded image.
 * @param region Row band and column bounds.
 * @param region.top First row.
 * @param region.bottom Row after the band.
 * @param region.left First column.
 * @param region.right Column after the region.
 * @returns Mean red, green and blue values.
 */
function measureRegionColor(png, { top, bottom, left, right }) {
    let red = 0;
    let green = 0;
    let blue = 0;
    let count = 0;
    for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
            const offset = (y * png.width + x) * 4;
            const alpha = png.data[offset + 3] / 255;
            red += png.data[offset] * alpha + 255 * (1 - alpha);
            green += png.data[offset + 1] * alpha + 255 * (1 - alpha);
            blue += png.data[offset + 2] * alpha + 255 * (1 - alpha);
            count++;
        }
    }
    return { red: red / count, green: green / count, blue: blue / count };
}

/** Compares two measured centroids within the capture's one-pixel roundoff.
 * @param left First centroid.
 * @param right Second centroid.
 * @param message Failure message.
 * @returns Nothing.
 */
function sameCenter(left, right, message) {
    assert.ok(Math.abs(left - right) <= 0.5, `${message}: ${left} vs ${right}`);
}

/**
 * Reads one exported layer's time-remap start as a local frame.
 * @param layer Exported root layer, or undefined when the animation has no such layer.
 * @returns Local frame, or null when the layer has no time remap.
 */
function remapStart(layer) {
    const keys = layer?.tm?.k;
    if (Array.isArray(keys)) {
        return Math.round(keys[0].s[0] * MOVIECLIP_FRAME_RATE);
    }
    return typeof keys === "number" ? Math.round(keys * MOVIECLIP_FRAME_RATE) : null;
}

/** Measures one band's dark-ink coverage and centroid, using the darkest channel so red, green and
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
    // z-order, single-frame and play-once probes: `zf`/`zb` share the geometry, one with the clip in
    // front of the overlay and one behind it.
    zf: { top: 465, bottom: 495 },
    zb: { top: 525, bottom: 555 },
    single: { top: 585, bottom: 615 },
    once: { top: 645, bottom: 675 },
    // A seven-frame clip, a clip that vanishes at stage frame 4, and a clip whose bare stop() is a
    // Canvas no-op.
    long: { top: 705, bottom: 735 },
    gone: { top: 765, bottom: 795 },
    bare: { top: 825, bottom: 855 },
    // A clip under a mask layer: the export omits masked content.
    mask: { top: 885, bottom: 915 },
    // gotoAndPlay followed by stop(): Canvas stops, the AIR-measured export keeps playing.
    goto: { top: 945, bottom: 975 },
    // A MovieClip item swapped for another at a keyframe (no tween).
    swap: { top: 990, bottom: 1030 },
    // A three-frame Graphic on its own Classic span, exported from a mid-span range.
    gsub: { top: 1075, bottom: 1105 },
    // The same span rotating 0 -> 20 deg, exported from the same mid-span range.
    grot: { top: 1130, bottom: 1200 },
};

// The z-order bands' overlay covers this stage region, so a sample there separates the two orders.
const EDGE_Z_REGION = { left: 30, right: 130 };

// The clip draws one 20 px rectangle per inner frame, so consecutive inner frames shift the centroid.
const EDGE_INNER_PITCH = 20;

/**
 * Builds the JSFL that saves the active fixture document and returns its dirty flag.
 * @param pathURI Expected document URI.
 * @param label Fixture label for the error message ("size" or "smoke").
 * @returns JSFL expression that saves the document and reads its dirty flag.
 */
function saveDocumentCode(pathURI, label) {
    return `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected MovieClip ${label} document"); if (fl.saveDocument(doc) !== true) throw new Error("fl.saveDocument returned false"); return doc.isModified(); })()`;
}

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
    // The z-order probes need a colour, not a centroid: their overlay covers this region completely.
    const zColors = { zf: { published: [], lottie: [] }, zb: { published: [], lottie: [] } };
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
            for (const [name, band] of Object.entries({ zf: EDGE_BANDS.zf, zb: EDGE_BANDS.zb })) {
                const region = { top: band.top, bottom: band.bottom, ...EDGE_Z_REGION };
                zColors[name].published.push(measureRegionColor(expected, region));
                zColors[name].lottie.push(measureRegionColor(rendered, region));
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
    /** Compares two measured region colours by their largest channel difference.
     * @param left First colour.
     * @param right Second colour.
     * @returns Largest absolute channel difference.
     */
    const colorError = (left, right) =>
        Math.max(Math.abs(left.red - right.red), Math.abs(left.green - right.green), Math.abs(left.blue - right.blue));
    /** Tells whether a region colour is neutral grey (no hue), within the given tolerance.
     * @param color Measured colour.
     * @param tolerance Allowed channel spread.
     * @returns True when the channels are within the tolerance of each other.
     */
    const isNeutral = (color, tolerance) =>
        Math.max(color.red, color.green, color.blue) - Math.min(color.red, color.green, color.blue) <= tolerance;
    // Z-order (a): with the clip on the ancestor's front layer it draws above the ancestor's other
    // content in both renders. With it behind, the export's single row still draws in front: the
    // published movie keeps the authoring order, so the two differ (measured limitation, below).
    // 6/255 covers the capture's cross-renderer rounding: the same fixture measures within 1 (run
    // 03-18-34) and a 3 px boundary tolerance in compareLottieFrames.
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        assert.ok(
            colorError(zColors.zf.published[frame], zColors.zf.lottie[frame]) <= 6,
            `clip in front of its ancestor's content must match at frame ${frame}: ` +
                `${JSON.stringify(zColors.zf.published[frame])} vs ${JSON.stringify(zColors.zf.lottie[frame])}`,
        );
        // A palette colour differs by at least 17 per channel in this region; the grey overlay by none.
        assert.ok(
            !isNeutral(zColors.zf.published[frame], 4),
            `clip in front must show the clip's colour at frame ${frame}: ` +
                JSON.stringify(zColors.zf.published[frame]),
        );
        // The #404040 overlay over white keeps every channel within 1, so 3 separates it from a hue.
        assert.ok(
            isNeutral(zColors.zb.published[frame], 3),
            `the published clip authored behind the overlay must be hidden at frame ${frame}: ` +
                JSON.stringify(zColors.zb.published[frame]),
        );
        // The two orders differ by roughly 25 per channel, far above the 3/255 capture noise.
        assert.ok(
            colorError(zColors.zb.published[frame], zColors.zb.lottie[frame]) >= 5,
            `a clip authored behind its ancestor's content still draws in front in the export at frame ` +
                `${frame} (known limitation): ${JSON.stringify(zColors.zb.published[frame])} vs ` +
                `${JSON.stringify(zColors.zb.lottie[frame])}`,
        );
    }
    // Playhead origin (b): a single-frame and a play-once ancestor both start the clip at inner frame 0
    // on its first visible stage frame and keep it advancing while it stays visible. The play-once
    // ancestor stops on its last frame at stage frame 3, which must not restart the clip.
    for (const [name, label] of [
        ["single", "single-frame ancestor"],
        ["once", "play-once ancestor"],
    ]) {
        const origin = bands[name].published[0].cx;
        assert.ok(spread(bands[name].published, `${name} published`) >= 30, `${label} lets the clip advance`);
        for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
            sameCenter(
                bands[name].published[frame].cx,
                origin + (frame % 5) * EDGE_INNER_PITCH,
                `${label} frame ${frame} must show inner frame ${frame % 5}`,
            );
            sameCenter(
                bands[name].lottie[frame].cx,
                bands[name].published[frame].cx,
                `${label} frame ${frame} must match the published movie`,
            );
        }
    }
    // A frame script's gotoAndPlay followed by stop(): the Canvas runtime's stop() only sets its paused
    // flag, so the published movie stops on the goto target, while the export follows the AIR-measured
    // rule that a goto's play state wins and keeps alternating. The script order itself is asserted
    // from the published window log below.
    // Measured in the published movie: the target's script runs inside the goto (S1,T,S2), and
    // gotoAndStop(1); play() keeps playing (frame 2 reached). AIR runs the target last and stays stopped.
    assert.deepEqual(
        capture.scriptLogs.order.slice(0, 3),
        ["S1", "T", "S2"],
        "the published goto must run the target script before the remaining source statements",
    );
    assert.ok(capture.scriptLogs.mirrorReached > 0, "the published gotoAndStop(1); play() must keep playing");
    const gotoPublished = bands.goto.published[0].cx;
    const gotoFirst = bands.goto.lottie[0].cx;
    assert.ok(
        bands.goto.published.every(({ area }) => area > 100),
        "Animate shows the goto-then-stop clip on every compared frame",
    );
    // A Canvas numeric goto is the zero-based inner index, so `gotoAndPlay(1)` lands on the same inner
    // frame in the published movie and the export (the first exported frame).
    sameCenter(gotoFirst, gotoPublished, "the numeric goto target must match the published inner frame");
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.goto.published[frame].cx,
            gotoPublished,
            `the published Canvas clip must stay on the goto target at frame ${frame}`,
        );
        sameCenter(
            bands.goto.lottie[frame].cx,
            gotoFirst + (frame % 2) * EDGE_INNER_PITCH,
            `the AIR-measured export must alternate two inner frames at frame ${frame}`,
        );
    }
    assert.ok(
        // The two window-logging probe clips use statements the simulator does not interpret.
        !exported.diagnostics.some(
            ({ kind, layer }) =>
                kind === "frame-script" &&
                !String(layer).startsWith("edge_mc_order") &&
                !String(layer).startsWith("edge_mc_mirror"),
        ),
        `the goto-then-stop script exports without a frame-script fallback: ${JSON.stringify(exported.diagnostics)}`,
    );
    assert.ok(
        // Guards the exclusion above: the window-logging probe must really fall back, not be silently skipped.
        exported.diagnostics.some(
            ({ kind, layer }) => kind === "frame-script" && String(layer).startsWith("edge_mc_order"),
        ),
        `the window-logging order probe reports a frame-script fallback: ${JSON.stringify(exported.diagnostics)}`,
    );
    // A mask ancestor: Animate's published movie renders the clipped clip, while the export omits every
    // mask/masked layer with a `mask` diagnostic (a documented limitation, measured here).
    assert.ok(
        bands.mask.published.some(({ area }) => area > 100),
        "Animate renders the masked clip",
    );
    assert.ok(
        bands.mask.lottie.every(({ area }) => area < 1),
        "the export omits the masked clip",
    );
    assert.ok(
        exported.diagnostics.some(({ kind }) => kind === "mask"),
        "the export reports the mask diagnostic for the masked layer",
    );
    // A seven-frame clip: the published capture advances past five inner frames and wraps at seven, and
    // the exported remap follows it.
    const longOrigin = bands.long.published[0].cx;
    assert.ok(
        spread(bands.long.published, "long published") >= 100,
        "the seven-frame clip advances past five inner frames",
    );
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.long.published[frame].cx,
            longOrigin + (frame % 7) * EDGE_INNER_PITCH,
            `seven-frame clip frame ${frame} must show inner frame ${frame % 7}`,
        );
        sameCenter(
            bands.long.lottie[frame].cx,
            bands.long.published[frame].cx,
            `seven-frame clip frame ${frame} must match the published movie`,
        );
    }
    // A three-frame Graphic on its own Classic span: the published playback and the export agree on
    // every frame (the Graphic restarts at its own keyframe's firstFrame).
    assert.ok(
        spread(bands.gsub.published, "gsub published") >= 30,
        "the pre-range Graphic band advances its inner frames",
    );
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.gsub.lottie[frame].cx,
            bands.gsub.published[frame].cx,
            `pre-range Graphic band frame ${frame} must match the published movie`,
        );
    }
    // The same Graphic span rotating 0 -> 20 deg: the exported row carries the published rotation on
    // every frame, so its centroid follows the published movie.
    assert.ok(
        spread(bands.grot.published, "grot published") >= 20,
        "the rotating pre-range Graphic band moves its pose",
    );
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.grot.lottie[frame].cx,
            bands.grot.published[frame].cx,
            `rotating pre-range Graphic band frame ${frame} must match the published movie`,
        );
    }
    assert.ok(
        !exported.diagnostics.some(({ layer }) => String(layer) === "edge_g_rot_layer"),
        `the rotating pre-range Graphic span exports a row, not a bake: ${JSON.stringify(exported.diagnostics)}`,
    );
    // A clip that vanishes at stage frame 4: both stop drawing it there and show nothing afterwards.
    for (let frame = 0; frame < 4; frame++) {
        assert.ok(bands.gone.published[frame].area > 100, `Animate shows the vanishing clip at frame ${frame}`);
        sameCenter(
            bands.gone.lottie[frame].cx,
            bands.gone.published[frame].cx,
            `vanishing clip frame ${frame} must match the published movie`,
        );
    }
    for (let frame = 4; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        assert.ok(bands.gone.published[frame].area < 1, `Animate hides the vanished clip at frame ${frame}`);
        assert.ok(bands.gone.lottie[frame].area < 1, `the export hides the vanished clip at frame ${frame}`);
    }
    // A bare stop(): the Canvas runtime resolves it to window.stop, so the published clip keeps looping
    // while the export follows Flash semantics and holds on the script frame (known divergence).
    const bareOrigin = bands.bare.published[0].cx;
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.bare.published[frame].cx,
            bareOrigin + (frame % 3) * EDGE_INNER_PITCH,
            `published bare stop frame ${frame} must keep looping`,
        );
        sameCenter(
            bands.bare.lottie[frame].cx,
            bareOrigin + Math.min(frame, 1) * EDGE_INNER_PITCH,
            `export bare stop frame ${frame} must hold inner frame 1`,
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
    // A range that starts inside a continuous appearance keeps counting from the appearance start:
    // exporting stage frames 4-11 must show inner 4 for the 5- and 7-frame clips exposed from frame 0.
    const midDir = join(outputDir, "mid-appearance");
    await Promise.all([
        mkdir(join(midDir, "lottie"), { recursive: true }),
        mkdir(join(midDir, "lottie-png"), { recursive: true }),
        mkdir(join(midDir, "difference-png"), { recursive: true }),
    ]);
    const midStartFrame = 5; // 1-based first exported frame: zero-based 4
    const midExport = requireToolSuccess(
        await runExportLottie({
            outputDir: join(midDir, "lottie"),
            startFrame: midStartFrame,
            endFrame: MOVIECLIP_FRAME_COUNT,
        }),
        "export_lottie mid-appearance range",
    );
    const midFrameCount = MOVIECLIP_FRAME_COUNT - midStartFrame + 1;
    assert.equal(midExport.frameCount, midFrameCount);
    const midAnimation = JSON.parse(await readFile(midExport.path, "utf8"));
    // Exported layer names are item names, so the probes read the remap starts themselves: a clip
    // whose appearance began before the range shows inner 4, one first exposed on the range start 0.
    const midRemaps = {
        mcStarts: midAnimation.layers.filter(({ refId }) => refId === "comp_edge_mc").map((layer) => remapStart(layer)),
        longStart: remapStart(midAnimation.layers.find(({ refId }) => refId === "comp_edge_mc_long")),
        graphicStart: remapStart(midAnimation.layers.find(({ refId }) => refId === "comp_edge_g_tween")),
        graphicRotStart: remapStart(midAnimation.layers.find(({ refId }) => refId === "comp_edge_g_rot")),
    };
    assert.ok(
        midRemaps.mcStarts.includes(4),
        `a clip whose appearance began at frame 0 shows inner 4 at stage frame 4: ${midRemaps.mcStarts.join(",")}`,
    );
    assert.ok(
        midRemaps.mcStarts.includes(0),
        `a clip first exposed on the range start shows inner 0: ${midRemaps.mcStarts.join(",")}`,
    );
    assert.equal(
        midRemaps.longStart,
        4,
        "the seven-frame clip counts from its appearance start, not from the range start",
    );
    assert.equal(
        midRemaps.graphicStart,
        1,
        "the Graphic counts the range offset once (span firstFrame 0 plus elapsed 4)",
    );
    assert.equal(
        midRemaps.graphicRotStart,
        1,
        "the rotating Graphic counts the range offset once and keeps the rotation",
    );
    // The edge fixture's render comparison is band-based (the authored z-order behind an overlay is a
    // measured divergence), so the mid-range probe compares the same bands frame by frame instead of
    // raw pixels: the clips' inner frames and poses must follow the published movie.
    const midBands = {
        nested: EDGE_BANDS.nested,
        recreate: EDGE_BANDS.recreate,
        late: EDGE_BANDS.late,
        long: EDGE_BANDS.long,
        gsub: EDGE_BANDS.gsub,
        grot: EDGE_BANDS.grot,
        // A span inside a nested symbol that began before the stage range: the Graphic's own 0-2
        // tween is at inner 4 when the range starts at stage frame 4, and its exported definition
        // keeps the full local span while the row picks the range-start playhead.
        anim: EDGE_BANDS.anim,
    };
    const midBandRows = Object.fromEntries(Object.keys(midBands).map((name) => [name, { published: [], lottie: [] }]));
    await withLottiePlayer(midAnimation, browserMetadata.playerBytes, browserMetadata.browserPath, async (page) => {
        for (let frame = 0; frame < midFrameCount; frame++) {
            const rendered = await renderLottieFrame(page, frame);
            await writeFile(
                join(midDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`),
                PNG.sync.write(rendered),
            );
            const expected = PNG.sync.read(await readFile(capture.framePaths[midStartFrame - 1 + frame]));
            for (const [name, band] of Object.entries(midBands)) {
                const published = measureBand(expected, band.top, band.bottom);
                const lottie = measureBand(rendered, band.top, band.bottom);
                assert.ok(
                    published.area > 100 && lottie.area > 100,
                    `${name} band shows its clip at stage frame ${midStartFrame - 1 + frame}`,
                );
                sameCenter(
                    lottie.cx,
                    published.cx,
                    `${name} band at stage frame ${midStartFrame - 1 + frame} must match the published movie`,
                );
                midBandRows[name].published.push(published.cx);
                midBandRows[name].lottie.push(lottie.cx);
            }
        }
    });
    const midAppearance = {
        startFrame: midStartFrame,
        frames: midFrameCount,
        remaps: midRemaps,
        bands: midBandRows,
    };
    await writeFile(join(midDir, "summary.json"), `${JSON.stringify(midAppearance, null, 2)}\n`);
    // A MovieClip item swapped for another at a keyframe (no tween): the published playhead and the
    // export must agree on every frame, and the first frame after the swap records whether it
    // continued from the appearance start or restarted at the new item.
    const swapRow = readback
        .split("\n")
        .find((row) => row.startsWith("swap\t"))
        .split("\t")[1]
        .split(",");
    const [swapFromItem, swapToItem, swapKeyframe, swapTween] = swapRow;
    // The Graphic pre-range band's readback: one item, one Classic span, the exported range length.
    const gsubRow = readback
        .split("\n")
        .find((row) => row.startsWith("gsub\t"))
        .split("\t")[1]
        .split(",");
    assert.deepEqual(gsubRow.slice(0, 2), ["edge_g_tween", "motion"], "the Graphic pre-range band is a Classic span");
    assert.equal(Number(gsubRow[2]), MOVIECLIP_FRAME_COUNT, "the Graphic pre-range layer holds the whole range");
    // The rotating Graphic band's readback: the same span with an authored 20 deg end pose.
    const grotRow = readback
        .split("\n")
        .find((row) => row.startsWith("grot\t"))
        .split("\t")[1]
        .split(",");
    assert.deepEqual(grotRow.slice(0, 2), ["edge_g_rot", "motion"], "the rotating Graphic band is a Classic span");
    assert.ok(
        Math.abs(Number(grotRow[2]) - 20) <= 0.01,
        `the rotating Graphic band's end pose reads back: ${grotRow[2]}`,
    );
    assert.equal(Number(grotRow[3]), MOVIECLIP_FRAME_COUNT, "the rotating Graphic layer holds the whole range");
    assert.equal(swapFromItem, "edge_mc_walk", "the swap band starts on its first clip item");
    assert.equal(swapToItem, "edge_mc_run", "the keyframe swaps to the second clip item");
    assert.equal(swapKeyframe, "4", "the swap sits on its keyframe");
    assert.equal(swapTween, "none", "the swap band has no tween");
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.swap.lottie[frame].cx,
            bands.swap.published[frame].cx,
            `swap band frame ${frame} must match the published movie`,
        );
    }
    const swapProbe = {
        from: swapFromItem,
        to: swapToItem,
        keyframe: Number(swapKeyframe),
        publishedInnerAtKeyframe: Math.round(
            (bands.swap.published[Number(swapKeyframe)].cx - bands.swap.published[0].cx) / EDGE_INNER_PITCH,
        ),
    };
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
            // Earlier-open probes: a clip past five inner frames, one vanishing mid-range, and one whose
            // bare stop() the Canvas runtime ignores.
            long: { innerFrames: 7, wrapsAtStageFrame: 7 },
            gone: { lastVisibleStageFrame: 3 },
            bare: { publishedLoops: true, exportHoldsInnerFrame: 1 },
            goto: { publishedStopsOnGotoTarget: true, exportKeepsAirGotoState: true },
            mask: { publishedRenders: true, exportOmits: true, diagnostic: "mask" },
        },
        // Z-order probe readings: the mean region colour with the clip in front and behind.
        zOrder: zColors,
        swapProbe,
        bands: Object.fromEntries(
            Object.entries(bands).map(([name, { published: expected, lottie }]) => [
                name,
                { published: expected.map(({ cx }) => cx), lottie: lottie.map(({ cx }) => cx) },
            ]),
        ),
        midAppearance,
    };
    await writeFile(join(outputDir, "edges-comparison.json"), `${JSON.stringify(summary, null, 2)}\n`);
    return {
        htmlPath,
        readback,
        bands: summary.bands,
        origin: summary.origin,
        midAppearance,
        swapProbe: summary.swapProbe,
        animationPath: exported.path,
    };
}

/**
 * Exports the behavior-switch fixture from its switch frame and compares it with the published
 * capture: both switch bands must keep counting their playhead from the appearance start (a same-item
 * Graphic -> MovieClip write and an item swap), and a single-frame band records whether Graphic
 * playback settings apply to a MovieClip item.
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
 * @returns Readback rows, band centroids, the exported remap starts and the published HTML path.
 */
export async function runMovieClipSwitchComparison(options) {
    const { document, outputDir, browserMetadata, runValue, runExportLottie, requireToolSuccess, publishDocument } =
        options;
    // The switch span needs a saved document, like the other Canvas fixtures.
    const readback = await createMovieClipSwitchFixture(runValue, document.pathURI);
    await writeFile(join(outputDir, "fixture-readback.tsv"), `${readback}\n`);
    const swapRow = readback
        .split("\n")
        .find((row) => row.startsWith("swap\t"))
        .split("\t")[1]
        .split(",");
    const [
        swapPrefixName,
        swapPrefixType,
        swapClipName,
        swapClipItemType,
        swapClipTypeAfter,
        swapStart,
        swapTween,
        swapFirstFrame,
        swapLoop,
    ] = swapRow;
    assert.equal(swapPrefixName, "g_switch", "the prefix holds the Graphic item");
    assert.equal(swapPrefixType, "graphic", "the Graphic prefix reports Graphic behavior");
    assert.equal(swapClipName, "mc_switch", "the keyframe holds the MovieClip item");
    assert.equal(swapClipItemType, "movie clip", "the runtime class of the switched item is a MovieClip");
    assert.equal(swapStart, "5", "the switch is on the tween keyframe");
    assert.equal(swapTween, "motion", "the switch sits on a Classic tween span");
    const symbolRow = readback
        .split("\n")
        .find((row) => row.startsWith("symbol\t"))
        .split("\t")[1]
        .split(",");
    const [
        symbolItem,
        symbolBefore,
        symbolAfter,
        symbolKeyType,
        symbolPrefixType,
        symbolPrefixStart,
        symbolKeyStart,
        symbolTweenType,
    ] = symbolRow;
    assert.equal(symbolItem, "mc_symbol", "one item holds both the prefix and the keyframe");
    assert.equal(symbolBefore, "movie clip", "the item reports MovieClip behavior before the write");
    assert.equal(symbolAfter, "graphic", "the prefix behavior write is accepted (same item, Graphic)");
    assert.equal(symbolPrefixType, "graphic", "the prefix frames keep the written Graphic behavior");
    assert.equal(symbolKeyType, "movie clip", "the keyframe returns the same item to MovieClip behavior");
    assert.equal(symbolPrefixStart, "0", "the Graphic behavior covers the prefix from frame 0");
    assert.equal(symbolKeyStart, "5", "the MovieClip behavior starts on the tween keyframe");
    assert.equal(symbolTweenType, "motion", "the switch keyframe sits on a Classic tween");
    const singleRow = readback
        .split("\n")
        .find((row) => row.startsWith("single\t"))
        .split("\t")[1]
        .split(",");
    const [singleItem, singleSymbolType, singleLoop, singleFirstFrame, singleWriteError] = singleRow;
    assert.equal(singleItem, "mc_single", "the single-frame band holds its MovieClip item");
    assert.equal(singleSymbolType, "graphic", "the Graphic behavior write is accepted for the single band");
    assert.ok(
        (singleLoop === "single frame" || singleLoop === "undefined") &&
            (singleFirstFrame === "1" || singleFirstFrame === "undefined"),
        `the single-frame write readback is measured, not assumed: loop=${singleLoop} firstFrame=${singleFirstFrame} ` +
            `${singleWriteError}`,
    );
    assert.equal(
        await runValue(saveDocumentCode(document.pathURI, "switch"), "save MovieClip switch fixture"),
        false,
        "saved MovieClip switch fixture is no longer modified",
    );
    // Read the saved document back: the same item/behavior/playback must still be there before publish.
    const savedSingle = String(
        await runValue(
            `(function () {
                var doc = fl.getDocumentDOM();
                if (!doc || doc.pathURI !== ${JSON.stringify(document.pathURI)}) throw new Error("Unexpected switch document");
                var timeline = doc.getTimeline();
                for (var index = 0; index < timeline.layers.length; index++) {
                    if (timeline.layers[index].name !== "mc_layer_switch_single") continue;
                    var frame = timeline.layers[index].frames[0];
                    var element = frame && frame.elements && frame.elements[0];
                    if (!element) throw new Error("Single band lost its element");
                    return [element.libraryItem.name, String(element.symbolType), String(element.loop),
                        String(element.firstFrame)].join("\t");
                }
                throw new Error("Single band layer missing");
            })()`,
            "read saved single-frame band",
        ),
    );
    assert.deepEqual(
        savedSingle.split("\t"),
        ["mc_single", singleSymbolType, singleLoop, singleFirstFrame],
        "the saved document keeps the single-frame band readback",
    );
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas switch movie",
    );
    assert.equal(published.ok, true, "Canvas switch publish did not report ok:true");
    const stem = (document.pathURI.split("/").at(-1) ?? "").replace(/\.fla$/i, "");
    const htmlPath = join(outputDir, `${stem}.html`);
    assert.ok((await stat(htmlPath).catch(() => null))?.isFile(), `publish wrote no HTML beside the FLA: ${htmlPath}`);
    const lottieDir = join(outputDir, "lottie");
    await mkdir(lottieDir, { recursive: true });
    await mkdir(join(outputDir, "lottie-png"), { recursive: true });
    await mkdir(join(outputDir, "difference-png"), { recursive: true });
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir, startFrame: SWITCH_RANGE_START, endFrame: SWITCH_RANGE_END }),
        "export_lottie MovieClip switch fixture",
    );
    const exportedFrames = SWITCH_RANGE_END - SWITCH_RANGE_START + 1;
    assert.equal(exported.frameCount, exportedFrames);
    assert.ok(
        !exported.diagnostics.some(({ layer }) => String(layer).startsWith("mc_layer_switch")),
        `the switch layers export without a bake diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animation = JSON.parse(await readFile(exported.path, "utf8"));
    const capture = await capturePublishedFrames(htmlPath, outputDir, browserMetadata.browserPath, {
        width: SWITCH_WIDTH,
        height: SWITCH_HEIGHT,
    });
    // The export starts at the switch, so exported frame 0 is published stage frame 5.
    const firstStageFrame = SWITCH_RANGE_START - 1;
    const renderResult = await options.renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths.slice(firstStageFrame),
        {
            outputDir,
            renderedDir: join(outputDir, "lottie-png"),
            differenceDir: join(outputDir, "difference-png"),
            logPath: options.logPath,
            frameCount: exportedFrames,
        },
    );
    /**
     * Reads the remap start of the root layer referencing one precomp.
     * @param refId Precomp asset id.
     * @returns Local frame, or null when no layer references it.
     */
    const remapStartOf = (refId) => remapStart(animation.layers.find(({ refId: id }) => id === refId));
    /**
     * Measures the published band on every stage frame and the rendered band on the exported frames.
     * @param band Band rows.
     * @returns Published and Lottie measurements, aligned on the exported frames.
     */
    const measureSwitchBand = async (band) => {
        const publishedMeasurements = [];
        for (let stageFrame = 0; stageFrame < SWITCH_FRAME_COUNT; stageFrame++) {
            const png = PNG.sync.read(await readFile(capture.framePaths[stageFrame]));
            publishedMeasurements.push(measureBand(png, band.top, band.bottom));
        }
        const lottieMeasurements = [];
        for (let frame = 0; frame < exportedFrames; frame++) {
            const png = PNG.sync.read(
                await readFile(join(outputDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`)),
            );
            lottieMeasurements.push(measureBand(png, band.top, band.bottom));
        }
        return { published: publishedMeasurements, lottie: lottieMeasurements };
    };
    const swapBand = await measureSwitchBand(SWITCH_BANDS.swap);
    const symbolBand = await measureSwitchBand(SWITCH_BANDS.symbol);
    /**
     * Reads the inner frame a band shows on one stage frame, relative to stage frame 0.
     * @param measurements Published band measurements.
     * @param stageFrame Zero-based stage frame.
     * @returns Inner frame index.
     */
    const innerFrameAt = (measurements, stageFrame) =>
        Math.round((measurements[stageFrame].cx - measurements[0].cx) / EDGE_INNER_PITCH);
    // (a) The item swap: the published clip continues the playhead from the appearance start instead
    // of restarting at the switch, and the export's remap starts on the same inner frame.
    assert.ok(
        swapBand.published.every(({ area }) => area > 100),
        "the published switch clip draws on every frame",
    );
    const swapInnerAtSwitch = innerFrameAt(swapBand.published, firstStageFrame);
    assert.equal(
        swapInnerAtSwitch,
        firstStageFrame % 3,
        "the published clip continues from its appearance start at the switch keyframe",
    );
    assert.equal(
        remapStartOf("comp_mc_switch"),
        swapInnerAtSwitch,
        "the exported MovieClip keeps the playhead a Graphic prefix already advanced",
    );
    for (let frame = 0; frame < exportedFrames; frame++) {
        sameCenter(
            swapBand.lottie[frame].cx,
            swapBand.published[firstStageFrame + frame].cx,
            `switch clip exported frame ${frame} must match the published movie`,
        );
    }
    // (b) The per-frame symbolType write: the published movie ignores it, so the clip keeps the item's
    // MovieClip playback, and the export must show the same inner frame the published movie does.
    const symbolInnerAtSwitch = innerFrameAt(symbolBand.published, firstStageFrame);
    assert.equal(
        symbolInnerAtSwitch,
        firstStageFrame % 3,
        "the published MovieClip ignores the per-instance behavior write and keeps ticking",
    );
    assert.equal(
        remapStartOf("comp_mc_symbol"),
        symbolInnerAtSwitch,
        "the exported clip must follow the item behavior the published movie plays",
    );
    for (let frame = 0; frame < exportedFrames; frame++) {
        sameCenter(
            symbolBand.lottie[frame].cx,
            symbolBand.published[firstStageFrame + frame].cx,
            `symbolType clip exported frame ${frame} must match the published movie`,
        );
    }
    // (c) The single-frame band lives on the prefix frames before the switch, so the whole timeline is
    // exported. The published prefix either holds inner 1 (Graphic playback applies) or ticks the
    // item's MovieClip; the export must show the same thing.
    const fullDir = join(outputDir, "full");
    await Promise.all([
        mkdir(join(fullDir, "lottie"), { recursive: true }),
        mkdir(join(fullDir, "lottie-png"), { recursive: true }),
    ]);
    const fullExport = requireToolSuccess(
        await runExportLottie({ outputDir: join(fullDir, "lottie") }),
        "export_lottie switch fixture full range",
    );
    assert.equal(fullExport.frameCount, SWITCH_FRAME_COUNT);
    const fullAnimation = JSON.parse(await readFile(fullExport.path, "utf8"));
    const singlePrefixFrames = SWITCH_RANGE_START - 1;
    const singlePublished = [];
    const singleLottie = [];
    await withLottiePlayer(fullAnimation, browserMetadata.playerBytes, browserMetadata.browserPath, async (page) => {
        for (let frame = 0; frame < singlePrefixFrames; frame++) {
            const rendered = await renderLottieFrame(page, frame);
            await writeFile(
                join(fullDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`),
                PNG.sync.write(rendered),
            );
            const expected = PNG.sync.read(await readFile(capture.framePaths[frame]));
            singlePublished.push(measureBand(expected, SWITCH_BANDS.single.top, SWITCH_BANDS.single.bottom));
            singleLottie.push(measureBand(rendered, SWITCH_BANDS.single.top, SWITCH_BANDS.single.bottom));
        }
    });
    const singleProbe = {
        readback: {
            symbolType: singleSymbolType,
            loop: singleLoop,
            firstFrame: singleFirstFrame,
            writeError: singleWriteError,
        },
        published: singlePublished.map(({ cx }) => cx),
        lottie: singleLottie.map(({ cx }) => cx),
        publishedStatic:
            Math.max(...singlePublished.map(({ cx }) => cx)) - Math.min(...singlePublished.map(({ cx }) => cx)) < 5,
    };
    await writeFile(join(fullDir, "single-probe.json"), `${JSON.stringify(singleProbe, null, 2)}\n`);
    for (let frame = 0; frame < singlePrefixFrames; frame++) {
        sameCenter(
            singleLottie[frame].cx,
            singlePublished[frame].cx,
            `single-frame band frame ${frame} must match the published movie`,
        );
    }
    const summary = {
        readback,
        range: { startFrame: SWITCH_RANGE_START, endFrame: SWITCH_RANGE_END, firstStageFrame },
        symbolTypeWrite: {
            before: symbolBefore,
            after: symbolAfter,
            prefixReadback: symbolPrefixType,
            accepted: symbolPrefixType === "graphic",
        },
        swapReadback: {
            prefixSymbolType: swapPrefixType,
            itemType: swapClipItemType,
            symbolTypeAfterSpan: swapClipTypeAfter,
            firstFrame: swapFirstFrame,
            loop: swapLoop,
        },
        remapStarts: { swap: remapStartOf("comp_mc_switch"), symbol: remapStartOf("comp_mc_symbol") },
        singleProbe,
        publishedInnerAtSwitch: { swap: swapInnerAtSwitch, symbol: symbolInnerAtSwitch },
        bands: {
            swap: {
                published: swapBand.published.map(({ cx }) => cx),
                lottie: swapBand.lottie.map(({ cx }) => cx),
            },
            symbol: {
                published: symbolBand.published.map(({ cx }) => cx),
                lottie: symbolBand.lottie.map(({ cx }) => cx),
            },
        },
        frames: renderResult.frames,
    };
    await writeFile(join(outputDir, "switch-comparison.json"), `${JSON.stringify(summary, null, 2)}\n`);
    return {
        htmlPath,
        readback,
        symbolTypeWrite: summary.symbolTypeWrite,
        publishedInnerAtSwitch: summary.publishedInnerAtSwitch,
        singleProbe: summary.singleProbe,
        bands: summary.bands,
        animationPath: exported.path,
    };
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
    // The Classic tween spans need a saved document; publish also reads the saved fixture.
    assert.equal(
        await runValue(saveDocumentCode(document.pathURI, "smoke"), "save MovieClip fixture"),
        false,
        "saved MovieClip fixture is no longer modified",
    );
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
    // The tween bands: measured in the published capture and the lottie render of the same band, so a
    // tween-keyframe restart or a wrong G pose shows as px, scale or rotation error.
    const tweenLayers = animation.layers.filter(({ refId }) => String(refId).startsWith("comp_mc_tween_"));
    assert.equal(tweenLayers.length, 4, "three tween bands plus the z-under band export as instance rows");
    for (const layer of tweenLayers) {
        assert.equal(
            animation.assets.filter(({ id }) => id === layer.refId).length,
            1,
            `${layer.refId} has one shared precomp`,
        );
    }
    assert.ok(
        !exported.diagnostics.some(({ layer }) => String(layer).startsWith("mc_layer_tween_")),
        `tweened MovieClips export without diagnostics: ${JSON.stringify(exported.diagnostics)}`,
    );
    // The two-span band is the only tween row with more than its endpoint keys.
    const twospanLayer = tweenLayers.find(({ refId }) => refId === "comp_mc_tween_twospan");
    const twospanRemap = remapFrames(twospanLayer);
    /** Reads the remap's inner frame at one parent frame.
     * @param frame Zero-based parent frame.
     * @returns Inner frame, or undefined when the remap has no key there.
     */
    const innerAt = (frame) => twospanRemap?.find(([time]) => time === frame)?.[1];
    assert.deepEqual(
        [0, 6, 7, 11].map(innerAt),
        [0, 6, 0, 4],
        "the two-span tween keeps one 7-frame playhead through its mid keyframe",
    );
    const rotateLayer = tweenLayers.find(({ refId }) => refId === "comp_mc_tween_rotate");
    const rotationValues = [0, 1].map((index) => {
        const value = rotateLayer?.ks?.r?.k?.[index]?.s;
        return Array.isArray(value) ? value[0] : value;
    });
    assert.ok(
        Math.abs(rotationValues[0]) <= 0.5 && Math.abs(rotationValues[1] - 20) <= 0.5,
        `the rotating tween exports one G rotation 0 -> 20, got ${rotationValues.join(" -> ")}`,
    );
    assert.ok((twospanLayer?.ks?.p?.k?.length ?? 0) >= 3, "the two-span tween exports one G key per keyframe");
    const tweenBandRecords = [];
    for (const band of MOVIECLIP_TWEEN_BANDS.filter(({ hidden }) => !hidden)) {
        const region = { ...band, layer: `mc_tween_${band.name}`, reason: "group" };
        for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
            const published = PNG.sync.read(await readFile(capture.framePaths[frame]));
            const rendered = PNG.sync.read(
                await readFile(join(outputDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`)),
            );
            const record = buildTweenRecord(
                frame,
                region,
                measureInk(published, band.top, band.bottom),
                measureInk(rendered, band.top, band.bottom),
            );
            tweenBandRecords.push(record);
            assert.ok(
                Math.abs(record.dx) <= 0.5 && Math.abs(record.dy) <= 0.5,
                `${band.name} frame ${frame} position differs by ${record.dx}/${record.dy} px`,
            );
            assert.ok(
                record.scaleError <= 0.01,
                `${band.name} frame ${frame} scale differs by ${record.scaleError * 100}%`,
            );
            if (band.rotation) {
                assert.ok(record.inkInsideBand, `${band.name} frame ${frame} ink leaves its band`);
                assert.ok(
                    record.rotationErrorDegrees <= 1,
                    `${band.name} frame ${frame} rotation differs by ${record.rotationErrorDegrees} degrees`,
                );
            }
        }
    }
    await writeFile(join(outputDir, "tween-bands.json"), `${JSON.stringify(tweenBandRecords, null, 2)}\n`);
    /**
     * Compares one exported sub-range's tween bands against the published capture.
     * @param directory Evidence directory holding the rendered frames.
     * @param label Failure label for the range.
     * @param firstFrame 1-based first exported frame.
     * @param frameCount Exported frame count.
     * @returns Per-frame band records.
     */
    const compareTweenBands = async (directory, label, firstFrame, frameCount) => {
        const records = [];
        for (const band of MOVIECLIP_TWEEN_BANDS.filter(({ hidden }) => !hidden)) {
            const region = { ...band, layer: `mc_tween_${band.name}`, reason: "group" };
            for (let frame = 0; frame < frameCount; frame++) {
                const published = PNG.sync.read(await readFile(capture.framePaths[firstFrame - 1 + frame]));
                const rendered = PNG.sync.read(
                    await readFile(join(directory, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`)),
                );
                const record = buildTweenRecord(
                    frame,
                    region,
                    measureInk(published, band.top, band.bottom),
                    measureInk(rendered, band.top, band.bottom),
                );
                records.push(record);
                assert.ok(
                    Math.abs(record.dx) <= 0.5 && Math.abs(record.dy) <= 0.5,
                    `${label} ${band.name} frame ${frame} position differs by ${record.dx}/${record.dy} px`,
                );
                assert.ok(
                    record.scaleError <= 0.01,
                    `${label} ${band.name} frame ${frame} scale differs by ${record.scaleError * 100}%`,
                );
                if (band.rotation) {
                    assert.ok(
                        record.rotationErrorDegrees <= 1,
                        `${label} ${band.name} frame ${frame} rotation differs by ${record.rotationErrorDegrees} degrees`,
                    );
                }
            }
        }
        return records;
    };
    // A sub-range that starts inside every tween span: the pre-range spans must take their row/G path
    // (no classic bake) and every exported frame must match the published movie.
    const subRangeDir = join(outputDir, "sub-range");
    await Promise.all([
        mkdir(join(subRangeDir, "lottie"), { recursive: true }),
        mkdir(join(subRangeDir, "lottie-png"), { recursive: true }),
        mkdir(join(subRangeDir, "difference-png"), { recursive: true }),
    ]);
    const subRangeStart = 5; // 1-based first exported frame: zero-based 4, inside the 0-10 spans
    const subExport = requireToolSuccess(
        await runExportLottie({
            outputDir: join(subRangeDir, "lottie"),
            startFrame: subRangeStart,
            endFrame: MOVIECLIP_FRAME_COUNT,
        }),
        "export_lottie MovieClip sub-range",
    );
    const subFrames = MOVIECLIP_FRAME_COUNT - subRangeStart + 1;
    assert.equal(subExport.frameCount, subFrames);
    assert.ok(
        !subExport.diagnostics.some(({ layer }) => String(layer).startsWith("mc_layer_tween_")),
        `pre-range tween spans export rows, not classic bakes: ${JSON.stringify(subExport.diagnostics)}`,
    );
    const subAnimation = JSON.parse(await readFile(subExport.path, "utf8"));
    /**
     * Reads one root layer's time-remap start from the sub-range export.
     * @param refId Precomp asset id.
     * @returns Local frame, or null when no layer references it.
     */
    const subRemap = (refId) => remapStart(subAnimation.layers.find((layer) => layer.refId === refId));
    assert.equal(subRemap("comp_mc_tween_move"), 4, "the 7-frame clip keeps its appearance playhead at frame 4");
    assert.equal(subRemap("comp_mc_loop"), 1, "the 3-frame loop counts from its appearance start");
    const subResult = await options.renderAndCompare(
        subAnimation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths.slice(subRangeStart - 1),
        {
            outputDir: subRangeDir,
            renderedDir: join(subRangeDir, "lottie-png"),
            differenceDir: join(subRangeDir, "difference-png"),
            logPath: options.logPath,
            frameCount: subFrames,
        },
    );
    const subBandRecords = await compareTweenBands(subRangeDir, "sub-range", subRangeStart, subFrames);
    const subRange = {
        startFrame: subRangeStart,
        frames: subFrames,
        remaps: { tweenMove: subRemap("comp_mc_tween_move"), loop: subRemap("comp_mc_loop") },
        bytes: Buffer.byteLength(JSON.stringify(subAnimation)),
        bands: subBandRecords,
        comparison: subResult.frames,
    };
    await writeFile(join(subRangeDir, "summary.json"), `${JSON.stringify(subRange, null, 2)}\n`);
    // A range that starts exactly on an existing span keyframe: the two-span layer's first span ends
    // at that keyframe and its second span starts there, so the boundary is neither pre-range nor
    // in-range. The published frames at and after the keyframe must still match.
    const keyframeDir = join(outputDir, "keyframe-range");
    await Promise.all([
        mkdir(join(keyframeDir, "lottie"), { recursive: true }),
        mkdir(join(keyframeDir, "lottie-png"), { recursive: true }),
        mkdir(join(keyframeDir, "difference-png"), { recursive: true }),
    ]);
    const keyframeRangeStart = 7; // 1-based first exported frame: zero-based 6, the two-span mid keyframe
    const keyframeExport = requireToolSuccess(
        await runExportLottie({
            outputDir: join(keyframeDir, "lottie"),
            startFrame: keyframeRangeStart,
            endFrame: MOVIECLIP_FRAME_COUNT,
        }),
        "export_lottie MovieClip keyframe range",
    );
    const keyframeFrames = MOVIECLIP_FRAME_COUNT - keyframeRangeStart + 1;
    assert.equal(keyframeExport.frameCount, keyframeFrames);
    assert.ok(
        !keyframeExport.diagnostics.some(({ layer }) => String(layer).startsWith("mc_layer_tween_")),
        `a keyframe at the range start exports rows, not bakes: ${JSON.stringify(keyframeExport.diagnostics)}`,
    );
    const keyframeAnimation = JSON.parse(await readFile(keyframeExport.path, "utf8"));
    const keyframeRemap = remapStart(keyframeAnimation.layers.find(({ refId }) => refId === "comp_mc_tween_twospan"));
    assert.equal(keyframeRemap, 6, "the two-span clip keeps counting through the keyframe at the range start");
    const keyframeResult = await options.renderAndCompare(
        keyframeAnimation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths.slice(keyframeRangeStart - 1),
        {
            outputDir: keyframeDir,
            renderedDir: join(keyframeDir, "lottie-png"),
            differenceDir: join(keyframeDir, "difference-png"),
            logPath: options.logPath,
            frameCount: keyframeFrames,
        },
    );
    const keyframeBandRecords = await compareTweenBands(
        keyframeDir,
        "keyframe-range",
        keyframeRangeStart,
        keyframeFrames,
    );
    const keyframeRange = {
        startFrame: keyframeRangeStart,
        frames: keyframeFrames,
        remaps: { twospan: keyframeRemap },
        bytes: Buffer.byteLength(JSON.stringify(keyframeAnimation)),
        bands: keyframeBandRecords,
        comparison: keyframeResult.frames,
    };
    await writeFile(join(keyframeDir, "summary.json"), `${JSON.stringify(keyframeRange, null, 2)}\n`);
    return {
        htmlPath,
        published: capture.framePaths,
        animationPath: exported.path,
        diagnostics: exported.diagnostics,
        frames: renderResult.frames,
        tweenBands: tweenBandRecords,
        subRange,
        keyframeRange,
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
