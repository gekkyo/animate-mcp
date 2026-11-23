// The MovieClip fixtures: their constants, Canvas clip builders and authoring JSFL (not in CI).
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";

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

export {
    COLORED_CLIP_JS,
    CONTOUR_HELPERS_JS,
    createMovieClipFixture,
    createMovieClipSizeFixture,
    createMovieClipSwitchFixture,
    EDGE_HEIGHT,
    readCreatejsSource,
    SWITCH_BANDS,
};
