import assert from "node:assert/strict";

// Stage documents and JSFL for the non-tween Lottie smoke fixtures (not in CI).

export const FRAME_COUNT = 12;
export const WIDTH = 550;
export const HEIGHT = 400;
export const FRAME_RATE = 24;

/** Creates a white 12-frame AS3 fixture with two overlapping moving rectangles per frame.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms fixture creation.
 */
export async function createMovingRectangleFixture(runValue, pathURI) {
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active Lottie smoke document"); doc.backgroundColor = "#FFFFFF"; doc.width = ${WIDTH}; doc.height = ${HEIGHT}; doc.frameRate = ${FRAME_RATE}; var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null; if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke"); var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"); fill.style = "solid"; fill.color = "#000000"; stroke.style = "noStroke"; try { doc.setCustomFill(fill); doc.setCustomStroke(stroke); timeline.layers[0].name = "lottie_smoke_back"; var backLayerObject = timeline.layers[0]; var frontLayer = timeline.addNewLayer("lottie_smoke_front", "normal", true), backLayer = -1; for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) if (timeline.layers[layerIndex] === backLayerObject) backLayer = layerIndex; if (backLayer < 0) throw new Error("Could not find Lottie smoke back layer"); for (var key = 1; key < ${FRAME_COUNT}; key++) { timeline.currentLayer = backLayer; timeline.insertKeyframe(key); timeline.currentLayer = frontLayer; timeline.insertKeyframe(key); } for (var frame = 0; frame < ${FRAME_COUNT}; frame++) { var left = 40 + frame * 8; timeline.currentFrame = frame; timeline.currentLayer = backLayer; fill.color = "#000000"; doc.setCustomFill(fill); doc.addNewRectangle({left: left, top: 40, right: left + 60, bottom: 100}, 0, false, true); timeline.currentLayer = frontLayer; fill.color = "#800000"; doc.setCustomFill(fill); doc.addNewRectangle({left: left + 30, top: 70, right: left + 90, bottom: 130}, 0, false, true); } timeline.currentFrame = 0; var ovalLayer = timeline.addNewLayer("lottie_smoke_oval", "normal", true); timeline.currentLayer = ovalLayer; fill.color = "#008000"; doc.setCustomFill(fill); doc.addNewOval({left: 240, top: 40, right: 320, bottom: 120}, false, true); } catch (error) { operationError = String(error); } finally { try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); } catch (error) { restoreError = String(error); } } if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError); if (operationError) throw new Error(operationError); fl.setActiveWindow(doc); return true; })()`;
    assert.equal(await runValue(code, "create moving rectangle fixture"), true);
}

/** Adds animated Graphic/MovieClip and unsupported-content instances to the fixture.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when the symbol has been added.
 */
export async function addTransformedSymbolFixture(runValue, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active Lottie smoke document");
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null, result = null;
        /** Creates a symbol with filled rectangle frames.
         * @param name Library item name.
         * @param count Number of frames.
         * @param color Rectangle fill color.
         * @param stroked Whether to add a visible stroke.
         * @param itemType Library symbol type.
         * @returns Nothing.
         */
        function makeGraphic(name, count, color, stroked, itemType) {
            if (!doc.library.addNewItem(itemType || "graphic", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            for (var key = 1; key < count; key++) { inner.currentLayer = 0; inner.insertKeyframe(key); }
            for (var frame = 0; frame < count; frame++) {
                inner.currentFrame = frame;
                fill.style = "solid"; fill.color = color; doc.setCustomFill(fill);
                stroke.style = stroked ? "solid" : "noStroke";
                if (stroked) {
                    // stroke.style and color alone do not replace a toolbar gradient paint.
                    var strokeFill = doc.getCustomFill("toolbar");
                    strokeFill.style = "solid"; strokeFill.color = "#FF0000";
                    stroke.shapeFill = strokeFill;
                    stroke.color = "#FF0000"; stroke.thickness = 3;
                }
                doc.setCustomStroke(stroke);
                var left = stroked ? 0 : 10 + frame * 3;
                doc.addNewRectangle({left: left, top: 0, right: left + 22, bottom: 25}, 0, false, !stroked);
                if (stroked) {
                    var shape = inner.layers[0].frames[frame].elements[0];
                    var rawShape = shape.contours ? shape : shape.shape;
                    var edgeStroke = rawShape.contours[0].getHalfEdge().getEdge().stroke;
                    if (String(edgeStroke.style) !== "solid" || String(edgeStroke.color).toUpperCase() !== "#FF0000" ||
                        !edgeStroke.shapeFill || String(edgeStroke.shapeFill.style) !== "solid") {
                        throw new Error("Stroked symbol paint readback mismatch");
                    }
                }
            }
            doc.exitEditMode();
        }
        /** Creates a symbol containing an oval for curve-diagnostic coverage.
         * @param name Library item name.
         * @returns Nothing.
         */
        function makeOval(name) {
            if (!doc.library.addNewItem("graphic", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            doc.addNewOval({left: 0, top: 0, right: 30, bottom: 30}, false, true);
            doc.exitEditMode();
        }
        /** Creates a symbol containing text for text-diagnostic coverage.
         * @param name Library item name.
         * @returns Nothing.
         */
        function makeText(name) {
            if (!doc.library.addNewItem("graphic", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            inner.layers[0].name = name + "_layer";
            doc.addNewText({left: 0, top: 0, right: 80, bottom: 20});
            inner.layers[0].frames[0].elements[0].setTextString("unsupported");
            doc.exitEditMode();
        }
        /** Creates a two-layer symbol with overlapping red and blue rectangles.
         * @param name Library item name.
         * @returns Nothing.
         */
        function makeStackedGraphic(name) {
            if (!doc.library.addNewItem("graphic", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            inner.layers[0].name = "stack_bottom";
            inner.addNewLayer("stack_top", "normal", true);
            var bottomIndex = -1, topIndex = -1;
            for (var layerIndex = 0; layerIndex < inner.layers.length; layerIndex++) {
                if (inner.layers[layerIndex].name === "stack_bottom") bottomIndex = layerIndex;
                if (inner.layers[layerIndex].name === "stack_top") topIndex = layerIndex;
            }
            if (bottomIndex < 0 || topIndex < 0) throw new Error("Could not find stacked symbol layers");
            inner.currentFrame = 0;
            inner.currentLayer = bottomIndex;
            fill.style = "solid"; fill.color = "#FF0000"; doc.setCustomFill(fill);
            doc.addNewRectangle({left: 0, top: 0, right: 60, bottom: 60}, 0, false, true);
            inner.currentLayer = topIndex;
            fill.color = "#0000FF"; doc.setCustomFill(fill);
            doc.addNewRectangle({left: 25, top: 25, right: 85, bottom: 85}, 0, false, true);
            doc.exitEditMode();
        }
        /** Places a symbol instance and applies optional playback, color and transform settings.
         * @param name Library item name.
         * @param layerName Stage timeline layer name.
         * @param x Stage x of the symbol's bounding-box center (not matrix tx or a vertex).
         * @param y Stage y of the symbol's bounding-box center (not matrix ty or a vertex).
         * @param loop Optional symbol playback mode.
         * @param firstFrame Optional zero-based inner frame.
         * @param colorMode Optional instance color mode.
         * @param rotation Optional rotation; enables the fixture's nonuniform scale too.
         * @returns The placed Animate symbol instance.
         */
        function place(name, layerName, x, y, loop, firstFrame, colorMode, rotation) {
            timeline = doc.getTimeline();
            timeline.currentFrame = 0;
            var layer = timeline.addNewLayer(layerName, "normal", true);
            timeline.currentLayer = layer;
            if (!doc.library.addItemToDocument({x: x, y: y}, name)) throw new Error("Could not place " + name);
            var instance = timeline.layers[layer].frames[0].elements[0];
            if (loop) instance.loop = loop;
            if (firstFrame !== undefined) instance.firstFrame = firstFrame;
            if (colorMode) {
                instance.colorMode = colorMode; instance.colorAlphaPercent = 0;
            }
            if (rotation !== undefined) {
                instance.rotation = rotation; instance.scaleX = 1.5; instance.scaleY = 0.8;
            }
            timeline.currentFrame = 0;
            return instance;
        }
        /** Runs one restore step and keeps every failure so later steps still run.
         * @param restore Restore step.
         * @returns Nothing.
         */
        function restoreStep(restore) {
            try { restore(); }
            catch (error) { restoreError = restoreError ? restoreError + "; " + String(error) : String(error); }
        }
        try {
        fill.style = "solid"; stroke.style = "noStroke"; doc.setCustomStroke(stroke);
        makeGraphic("lottie_loop", 3, "#008000", false);
        makeGraphic("lottie_once", 15, "#0000FF", false);
        makeGraphic("lottie_once_short", 3, "#FF00FF", false);
        makeGraphic("lottie_single", 3, "#008080", false);
        makeGraphic("lottie_long", 15, "#800080", false);
        makeGraphic("lottie_static_alpha", 1, "#FF0000", false, "movie clip");
        makeGraphic("lottie_movie", 3, "#FF8000", false, "movie clip");
        doc.library.editItem("lottie_movie");
        var movieFrame = doc.getTimeline().layers[0].frames[2];
        if (movieFrame.startFrame !== 2) throw new Error("MovieClip script target is not a keyframe");
        movieFrame.actionScript = "// parser smoke\\nstop()";
        if (movieFrame.actionScript !== "// parser smoke\\nstop()") throw new Error("MovieClip script readback differs");
        doc.exitEditMode();
        makeGraphic("lottie_stroke", 1, "#000000", true);
        makeOval("lottie_curve");
        makeText("lottie_text");
        makeStackedGraphic("lottie_stacked");
        place("lottie_loop", "smoke_graphic_loop", 12, 160, "loop", 2, null, 30);
        place("lottie_once", "smoke_graphic_once", 130, 160, "play once", 2);
        place("lottie_once_short", "smoke_graphic_once_short", 12, 200, "play once", 2);
        place("lottie_single", "smoke_graphic_single", 250, 160, "single frame", 2);
        place("lottie_long", "smoke_graphic_long", 370, 160, "loop", 2);
        // Keep MovieClip off-canvas: Animate's editor PNG may hold frame 1 while Lottie plays it.
        place("lottie_movie", "smoke_movieclip", -500, 240);
        place("lottie_single", "smoke_matrix", 300, 300, "single frame", 0, null, 30);
        place("lottie_loop", "smoke_color_effect", -500, -500, null, undefined, "advanced");
        place("lottie_stroke", "smoke_inner_stroke", -500, -500);
        place("lottie_curve", "smoke_inner_curve", -500, -500);
        place("lottie_text", "smoke_inner_text", -500, -500);
        place("lottie_stacked", "smoke_symbol_stacking", 400, 260);
        var staticAlpha = place("lottie_static_alpha", "smoke_static_alpha", 35, 330);
        // Shear keeps the instance off the symbol-row path so it flattens to a shape layer.
        staticAlpha.skewX = 20;
        if (Math.abs(staticAlpha.skewX - 20) > 0.5) throw new Error("Static alpha skew readback mismatch");
        if (typeof doc.setInstanceAlpha === "function") {
            doc.selection = [staticAlpha];
            doc.setInstanceAlpha(50);
            if (staticAlpha.colorAlphaPercent !== 50 || String(staticAlpha.colorMode) !== "alpha") {
                throw new Error("Static MovieClip alpha readback mismatch");
            }
        }
        var degenerate = place("lottie_loop", "smoke_matrix_degenerate", -500, -500);
        degenerate.scaleX = 0;
        if (!doc.library.addNewItem("graphic", "lottie_nested_outer")) throw new Error("Could not create nested parent");
        doc.library.editItem("lottie_nested_outer");
        timeline = doc.getTimeline();
        timeline.currentLayer = 0;
        timeline.insertFrames(${FRAME_COUNT - 1}, false, 0);
        timeline.currentFrame = 0;
        if (!doc.library.addItemToDocument({x: 0, y: 0}, "lottie_loop")) throw new Error("Could not add nested child");
        var nestedChild = timeline.layers[0].frames[0].elements[0];
        nestedChild.scaleX = 1.5; nestedChild.scaleY = 1.5;
        if (Math.abs(nestedChild.matrix.a) < 1.4 || Math.abs(nestedChild.matrix.d) < 1.4) {
            throw new Error("Nested child scale readback differs");
        }
        doc.exitEditMode();
        var nestedParent = place("lottie_nested_outer", "smoke_nested", -700, -500);
        nestedParent.rotation = 30;
        if (Math.abs(nestedParent.rotation - 30) > 0.1) throw new Error("Nested parent rotation readback differs");
        timeline = doc.getTimeline();
        timeline.currentFrame = 0;
        var mixedLayer = timeline.addNewLayer("smoke_same_layer_stack", "normal", true);
        timeline.currentLayer = mixedLayer;
        fill.style = "solid"; fill.color = "#FF0000"; doc.setCustomFill(fill);
        doc.addNewRectangle({left: 420, top: 260, right: 500, bottom: 340}, 0, false, true);
        if (!doc.library.addItemToDocument({x: 420, y: 260}, "lottie_loop")) {
            throw new Error("Could not add same-layer overlapping symbol");
        }
        var mixedElements = timeline.layers[mixedLayer].frames[0].elements;
        if (!mixedElements || mixedElements.length !== 2) {
            throw new Error("Same-layer fixture did not retain exactly two elements");
        }
        var mixedOrder = [];
        for (var elementIndex = 0; elementIndex < mixedElements.length; elementIndex++) {
            var mixedElement = mixedElements[elementIndex];
            mixedOrder.push(mixedElement.elementType === "instance"
                ? "instance:" + mixedElement.libraryItem.name
                : String(mixedElement.elementType));
        }
        result = mixedOrder.join("\\t");
        } catch (error) {
            operationError = String(error);
        } finally {
            restoreStep(function () { doc.selectNone(); });
            restoreStep(function () { doc.setCustomFill(originalFill); });
            restoreStep(function () { doc.setCustomStroke(originalStroke); });
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        return result;
    })()`;
    return String(await runValue(code, "add transformed Graphic fixture"));
}

/** Draws stroke, fill-alpha and open-path fixtures on frame 13.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Fixture locations and Animate edge readbacks.
 */
export async function addStrokeComparisonFixtures(runValue, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active document before stroked shapes");
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null;
        var joins = ["miter", "round", "bevel"], readbacks = [];
        function configureStroke(join, thickness, miterLimit) {
            stroke.style = "solid"; stroke.color = "#FF0000"; stroke.thickness = thickness;
            stroke.capType = "round"; stroke.joinType = join; stroke.miterLimit = miterLimit;
            doc.setCustomStroke(stroke);
        }
        function readJoin(layerIndex, name, left) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT}].elements, shape = elements && elements[0], contour = null;
            if (!shape) throw new Error("Missing join shape: " + name);
            var rawShape = shape.contours ? shape : shape.shape;
            for (var i = 0; i < rawShape.contours.length; i++) {
                if (rawShape.contours[i].interior && rawShape.contours[i].fill && rawShape.contours[i].fill.style === "solid") contour = rawShape.contours[i];
            }
            if (!contour) throw new Error("Missing solid join contour: " + name);
            var edge = contour.getHalfEdge(), first = edge.id, id = null, values = [], guard = 0;
            while (String(id) !== String(first) && guard++ < 128) {
                values.push(String(edge.getEdge().stroke.joinType));
                edge = edge.getNext(); id = edge && edge.id;
            }
            if (!edge || String(id) !== String(first)) throw new Error("Join contour did not close: " + name);
            readbacks.push("join\\t" + name + "\\t" + left + "\\t" + values.join(","));
        }
        function readAlpha(layerIndex) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing translucent stroke shape");
            var rawShape = shape.contours ? shape : shape.shape, colors = [];
            for (var i = 0; i < rawShape.contours.length; i++) {
                var contour = rawShape.contours[i];
                if (!contour.interior || !contour.fill || contour.fill.style !== "solid") continue;
                var edge = contour.getHalfEdge(), first = edge.id, id = null, guard = 0;
                while (String(id) !== String(first) && guard++ < 128) {
                    colors.push(String(edge.getEdge().stroke.color));
                    edge = edge.getNext(); id = edge && edge.id;
                }
                if (!edge || String(id) !== String(first)) throw new Error("Translucent stroke contour did not close");
            }
            if (!colors.length) throw new Error("Missing translucent stroke edges");
            readbacks.push("alpha\\t" + colors.join(","));
        }
        function readFillAlpha(layerIndex) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing translucent fill shape");
            var rawShape = shape.contours ? shape : shape.shape, colors = [];
            for (var i = 0; i < rawShape.contours.length; i++) {
                var contour = rawShape.contours[i];
                if (contour.interior && contour.fill && contour.fill.style === "solid") colors.push(String(contour.fill.color));
            }
            if (!colors.length) throw new Error("Missing translucent fill contour");
            for (var c = 0; c < rawShape.contours.length; c++) {
                var first = rawShape.contours[c].getHalfEdge(), edge = first, guard = 0;
                do {
                    var edgeStroke = edge.getEdge().stroke;
                    if (edgeStroke && edgeStroke.style !== "noStroke") throw new Error("Fill-only fixture still has a stroke: " + edgeStroke.style);
                    edge = edge.getNext();
                } while (edge && String(edge.id) !== String(first.id) && guard++ < 128);
            }
            readbacks.push("fill\\t" + colors.join(","));
        }
        function readPathStroke(layerIndex, tag, expectedCap, left, top) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing path fixture: " + tag);
            var rawShape = shape.contours ? shape : shape.shape, values = [], points = [];
            for (var i = 0; i < rawShape.contours.length; i++) {
                var contour = rawShape.contours[i], edge = contour.getHalfEdge(), firstId = edge && edge.id, guard = 0;
                while (edge && guard++ < 128) {
                    var edgeInfo = edge.getEdge(), strokeInfo = edgeInfo && edgeInfo.stroke;
                    if (strokeInfo && strokeInfo.style !== "noStroke") {
                        values.push(String(strokeInfo.capType) + ":" + String(strokeInfo.color));
                        var vertex = edge.getVertex();
                        points.push(String(vertex.x) + "," + String(vertex.y));
                    }
                    edge = edge.getNext();
                    if (edge && String(edge.id) === String(firstId)) break;
                }
            }
            if (!values.length) throw new Error("Missing path stroke edges: " + tag);
            var unique = {};
            for (var j = 0; j < values.length; j++) unique["$" + values[j]] = true;
            var keys = [];
            for (var key in unique) keys.push(key.substring(1));
            if (keys.length !== 1 || keys[0] !== expectedCap + ":#FF0000") throw new Error("Unexpected path stroke readback: " + tag + " " + keys.join(","));
            readbacks.push(tag + "\\t" + left + "\\t" + top + "\\t" + points.join(";") + "\\t" + keys[0]);
        }
        function readOpenCurve(layerIndex, left, top, controlX, controlY) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT + 3}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing open curve fixture");
            var rawShape = shape.contours ? shape : shape.shape;
            if (rawShape.contours.length !== 1) throw new Error("Open curve must have exactly one contour");
            var contour = rawShape.contours[0], edge = contour.getHalfEdge(), firstId = edge && edge.id, rows = [], guard = 0;
            if (contour.interior || contour.orientation === 1 || contour.orientation === -1) {
                throw new Error("Open curve did not read back as a non-interior open contour");
            }
            while (edge && guard++ < 8) {
                var edgeInfo = edge.getEdge(), vertex = edge.getVertex(), controls = [];
                if (!edgeInfo || edgeInfo.isLine !== 0) throw new Error("Open curve edge did not read back as curved");
                for (var controlIndex = 0; controlIndex < 3; controlIndex++) {
                    var point = edgeInfo.getControl(controlIndex);
                    controls.push(point && [Number(point.x), Number(point.y)]);
                }
                rows.push({vertex: [Number(vertex.x), Number(vertex.y)], controls: controls});
                edge = edge.getNext();
                if (edge && String(edge.id) === String(firstId)) break;
            }
            if (rows.length !== 2 || !edge || String(edge.id) !== String(firstId)) {
                throw new Error("Open curve should walk exactly two half-edges");
            }
            var expected = [[left, top], [controlX, controlY], [520, 180]];
            for (var rowIndex = 0; rowIndex < rows.length; rowIndex++) {
                for (var pointIndex = 0; pointIndex < 3; pointIndex++) {
                    if (rows[rowIndex].controls[pointIndex][0] !== expected[pointIndex][0] ||
                        rows[rowIndex].controls[pointIndex][1] !== expected[pointIndex][1]) {
                        throw new Error("Open curve control readback mismatch");
                    }
                }
            }
            readbacks.push("open-curve\\t" + left + "\\t" + top + "\\t" + controlX + "," + controlY);
        }
        /** Reads all half-edges and uniform stroke values for an open graph fixture.
         * @param layerIndex Timeline layer containing the fixture.
         * @param tag Readback tag.
         * @param expectedEdges Expected unique edge count.
         * @param expectedCurvedEdges Expected unique curved-edge count.
         * @returns Nothing.
         */
        function readOpenGraph(layerIndex, tag, expectedEdges, expectedCurvedEdges) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT + 5}].elements, shape = elements && elements[0];
            if (tag === "open-branch") elements = timeline.layers[layerIndex].frames[${FRAME_COUNT + 6}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing open graph fixture: " + tag);
            var rawShape = shape.contours ? shape : shape.shape;
            if (rawShape.contours.length !== 1) throw new Error("Open graph must have one contour: " + tag);
            var contour = rawShape.contours[0], edge = contour.getHalfEdge(), firstId = edge && edge.id, guard = 0;
            var halfEdges = 0, curvedEdges = 0, strokeValues = {}, geometries = {};
            if (!contour || contour.interior || contour.orientation === 1 || contour.orientation === -1) {
                throw new Error("Open graph must read back as a non-interior contour: " + tag);
            }
            while (edge && guard++ < 64) {
                var info = edge.getEdge(), points = [];
                if (!info) throw new Error("Open graph edge is unreadable: " + tag);
                for (var controlIndex = 0; controlIndex < 3; controlIndex++) {
                    var point = info.getControl(controlIndex);
                    points.push([Number(point.x), Number(point.y)]);
                }
                var start = points[0], end = points[2];
                var endpointA = start[0] + "," + start[1], endpointB = end[0] + "," + end[1];
                var geometry = endpointA < endpointB ? endpointA + "|" + endpointB : endpointB + "|" + endpointA;
                if (info.isLine === 0) {
                    curvedEdges++;
                    geometry += "|" + points[1][0] + "," + points[1][1];
                }
                geometries["$" + geometry] = true;
                var strokeInfo = info.stroke;
                if (!strokeInfo || strokeInfo.style !== "solid") throw new Error("Open graph stroke is not solid: " + tag);
                strokeValues["$" + strokeInfo.color + ":" + strokeInfo.thickness + ":" + strokeInfo.capType] = true;
                halfEdges++;
                edge = edge.getNext();
                if (edge && String(edge.id) === String(firstId)) break;
            }
            var geometryCount = 0, curvedCount = 0, geometryKey;
            for (geometryKey in geometries) if (geometries.hasOwnProperty(geometryKey)) {
                geometryCount++;
                if (geometryKey.indexOf("|") !== geometryKey.lastIndexOf("|")) curvedCount++;
            }
            var strokeCount = 0;
            for (var strokeKey in strokeValues) if (strokeValues.hasOwnProperty(strokeKey)) strokeCount++;
            if (!edge || String(edge.id) !== String(firstId) || halfEdges !== expectedEdges * 2 ||
                geometryCount !== expectedEdges || curvedCount !== expectedCurvedEdges || strokeCount !== 1 ||
                String(strokeKey).indexOf("#FF0000:8:round") < 0) {
                throw new Error("Open graph readback mismatch: " + tag + " edges=" + geometryCount +
                    " curved=" + curvedCount + " halfEdges=" + halfEdges);
            }
            readbacks.push(tag + "\\t" + geometryCount + "\\t" + curvedCount + "\\t" + halfEdges);
        }
        function readStrokeOnlyRectangle(layerIndex) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing no-fill rectangle");
            var rawShape = shape.contours ? shape : shape.shape, styles = [];
            for (var i = 0; i < rawShape.contours.length; i++) {
                var contour = rawShape.contours[i];
                if (contour.interior && contour.fill) styles.push(String(contour.fill.style));
            }
            if (styles.indexOf("solid") >= 0) throw new Error("Stroke-only rectangle unexpectedly has a solid fill");
            readbacks.push("closed-no-fill\\t" + styles.join(","));
        }
        try {
            fill.style = "solid"; fill.color = "#000000"; doc.setCustomFill(fill);
            configureStroke("miter", 4, 3);
            var bandLayer = timeline.addNewLayer("lottie_stroke_band", "normal", true);
            timeline.currentLayer = bandLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
            doc.addNewRectangle({left: 40, top: 40, right: 100, bottom: 100}, 0, false, false);
            for (var joinIndex = 0; joinIndex < joins.length; joinIndex++) {
                var join = joins[joinIndex], left = 35 + joinIndex * 165;
                var layer = timeline.addNewLayer("lottie_join_" + join, "normal", true);
                timeline.currentLayer = layer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
                configureStroke(join, 24, 4);
                doc.addNewRectangle({left: left, top: 160, right: left + 110, bottom: 260}, 0, false, false);
                readJoin(layer, join, left);
            }
            fill.color = "#FFFFFF"; doc.setCustomFill(fill);
            stroke.color = "#FF000080"; stroke.thickness = 4; stroke.joinType = "miter"; stroke.miterLimit = 3;
            doc.setCustomStroke(stroke);
            var alphaLayer = timeline.addNewLayer("lottie_stroke_alpha", "normal", true);
            timeline.currentLayer = alphaLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
            doc.addNewRectangle({left: 450, top: 20, right: 510, bottom: 80}, 0, false, false);
            readAlpha(alphaLayer);
            // setCustomStroke only affects the selection, so select the keyframe's shape before recoloring.
            timeline.insertKeyframe(${FRAME_COUNT + 1}); timeline.currentFrame = ${FRAME_COUNT + 1};
            doc.selection = timeline.layers[alphaLayer].frames[${FRAME_COUNT + 1}].elements;
            stroke.color = "#FF0000FF"; doc.setCustomStroke(stroke);
            timeline.insertKeyframe(${FRAME_COUNT + 2}); timeline.currentFrame = ${FRAME_COUNT + 2};
            doc.selection = timeline.layers[alphaLayer].frames[${FRAME_COUNT + 2}].elements;
            stroke.color = "#FF000040"; doc.setCustomStroke(stroke);
            doc.selectNone();
            var varyingColors = [];
            for (var alphaFrame = ${FRAME_COUNT}; alphaFrame < ${FRAME_COUNT + 3}; alphaFrame++) {
                timeline.currentFrame = alphaFrame;
                var alphaShape = timeline.layers[alphaLayer].frames[alphaFrame].elements[0], alphaRaw = alphaShape.contours ? alphaShape : alphaShape.shape;
                varyingColors.push(String(alphaRaw.contours[1].getHalfEdge().getEdge().stroke.color));
            }
            readbacks.push("varying\\t" + varyingColors.join(","));
            fill.style = "solid"; fill.color = "#0000FF80"; doc.setCustomFill(fill);
            stroke.style = "noStroke"; doc.setCustomStroke(stroke);
            var fillLayer = timeline.addNewLayer("lottie_fill_alpha", "normal", true);
            timeline.currentLayer = fillLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
            // 4th argument suppresses the stroke; the toolbar noStroke style alone does not.
            doc.addNewRectangle({left: 450, top: 100, right: 510, bottom: 160}, 0, false, true);
            readFillAlpha(fillLayer);
            doc.selectNone(); // with a selection, setCustom* recolors it instead of the toolbar
            fill.color = "#00FF00"; doc.setCustomFill(fill);
            // 6-digit color keeps the previous fixture's alpha in the toolbar stroke; state opaque explicitly.
            stroke = doc.getCustomStroke("toolbar"); stroke.style = "solid";
            stroke.color = "#FF0000FF"; stroke.thickness = 4; stroke.joinType = "miter"; stroke.miterLimit = 3;
            stroke.capType = "round"; doc.setCustomStroke(stroke);
            var noFillLayer = timeline.addNewLayer("lottie_closed_no_fill_stroke", "normal", true);
            timeline.currentLayer = noFillLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
            doc.addNewRectangle({left: 35, top: 280, right: 105, bottom: 340}, 0, true, false);
            readStrokeOnlyRectangle(noFillLayer);
            readPathStroke(noFillLayer, "closed-no-fill-stroke", "round", 35, 280);
            var caps = ["none", "round", "square"], capReadbacks = [];
            for (var capIndex = 0; capIndex < caps.length; capIndex++) {
                var cap = caps[capIndex], left = 145 + capIndex * 115;
                stroke.capType = cap; doc.setCustomStroke(stroke);
                var capLayer = timeline.addNewLayer("lottie_open_line_" + cap, "normal", true);
                timeline.currentLayer = capLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
                // unverified: addNewLine exposes a traversable open raw-shape contour in Animate.
                doc.addNewLine({x: left, y: 310}, {x: left + 80, y: 350});
                readPathStroke(capLayer, "open-line-" + cap, cap, left, 310);
                capReadbacks.push({cap: cap, left: left, top: 310});
            }
            stroke.capType = "round"; doc.setCustomStroke(stroke);
            var curveLayer = timeline.addNewLayer("lottie_open_curve", "normal", true);
            timeline.currentLayer = curveLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 3}); timeline.currentFrame = ${FRAME_COUNT + 3};
            var curvePath = fl.drawingLayer.newPath();
            curvePath.addCurve(440, 180, 480, 245, 520, 180);
            curvePath.makeShape(true, false);
            doc.selection = timeline.layers[curveLayer].frames[${FRAME_COUNT + 3}].elements;
            doc.setCustomStroke(stroke);
            doc.selectNone();
            readOpenCurve(curveLayer, 440, 180, 480, 245);
            // Drawn end-to-start so the first half-edge starts at the opposite endpoint.
            var reverseLayer = timeline.addNewLayer("lottie_open_curve_reversed", "normal", true);
            timeline.currentLayer = reverseLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 4}); timeline.currentFrame = ${FRAME_COUNT + 4};
            var reversePath = fl.drawingLayer.newPath();
            reversePath.addCurve(520, 270, 480, 335, 440, 270);
            reversePath.makeShape(true, false);
            doc.selection = timeline.layers[reverseLayer].frames[${FRAME_COUNT + 4}].elements;
            doc.setCustomStroke(stroke);
            doc.selectNone();
            configureStroke("miter", 8, 3);
            stroke.color = "#FF0000"; stroke.capType = "round"; doc.setCustomStroke(stroke);
            for (var clearChainLayer = 0; clearChainLayer < timeline.layers.length; clearChainLayer++) {
                timeline.currentLayer = clearChainLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 5});
            }
            timeline.currentFrame = ${FRAME_COUNT + 5};
            var chainLayer = timeline.addNewLayer("lottie_open_chain_curve", "normal", true);
            timeline.currentLayer = chainLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 5}); timeline.currentFrame = ${FRAME_COUNT + 5};
            var chainPath = fl.drawingLayer.newPath();
            chainPath.addCurve(120, 180, 150, 210, 180, 180);
            chainPath.makeShape(true, false);
            doc.selection = timeline.layers[chainLayer].frames[${FRAME_COUNT + 5}].elements;
            doc.setCustomStroke(stroke); doc.selectNone();
            doc.addNewLine({x: 180, y: 180}, {x: 250, y: 180});
            doc.addNewLine({x: 250, y: 180}, {x: 320, y: 210});
            readOpenGraph(chainLayer, "open-chain", 3, 1);
            for (var clearBranchLayer = 0; clearBranchLayer < timeline.layers.length; clearBranchLayer++) {
                timeline.currentLayer = clearBranchLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 6});
            }
            timeline.currentFrame = ${FRAME_COUNT + 6};
            var branchLayer = timeline.addNewLayer("lottie_open_branch", "normal", true);
            timeline.currentLayer = branchLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 6}); timeline.currentFrame = ${FRAME_COUNT + 6};
            // Use three endpoint-to-junction segments; a line passing through the junction is split into two edges.
            doc.addNewLine({x: 410, y: 170}, {x: 380, y: 170});
            doc.addNewLine({x: 410, y: 170}, {x: 440, y: 170});
            doc.addNewLine({x: 410, y: 170}, {x: 410, y: 220});
            readOpenGraph(branchLayer, "open-branch", 3, 0);
        } catch (error) {
            operationError = String(error);
        } finally {
            try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); }
            catch (error) { restoreError = String(error); }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        return readbacks.join("\\n");
    })()`;
    const result = String(await runValue(code, "draw stroke join fixtures"));
    const rows = result.split("\n");
    const alphaRow = rows.find((line) => line.startsWith("alpha\t"));
    assert.ok(alphaRow, "Animate translucent stroke readback is missing");
    const alphaColors = alphaRow.split("\t")[1].split(",");
    assert.ok(alphaColors.length > 0);
    assert.deepEqual([...new Set(alphaColors.map((color) => color.toUpperCase()))], ["#FF000080"]);
    const varyingRow = rows.find((line) => line.startsWith("varying\t"));
    assert.deepEqual(
        varyingRow
            ?.split("\t")[1]
            .split(",")
            .map((color) => color.toUpperCase()),
        ["#FF000080", "#FF0000", "#FF000040"], // opaque reads back as 6 digits
    );
    const fillRow = rows.find((line) => line.startsWith("fill\t"));
    assert.ok(
        fillRow
            ?.split("\t")[1]
            .split(",")
            .some((color) => color.toUpperCase() === "#0000FF80"),
    );
    const joins = rows
        .filter((line) => line.startsWith("join\t"))
        .map((line) => {
            const [, join, leftText, edgeValuesText] = line.split("\t");
            const edgeValues = (edgeValuesText ?? "").split(",");
            assert.ok(join && leftText && edgeValues.length > 0, `Invalid Animate join readback row: ${line}`);
            assert.deepEqual([...new Set(edgeValues)], [join], `Animate join readback differs across ${join} edges`);
            return { join, left: Number(leftText), top: 160 };
        });
    assert.deepEqual(
        joins.map(({ join }) => join),
        ["miter", "round", "bevel"],
    );
    const closedNoFillRow = rows.find((line) => line.startsWith("closed-no-fill\t"));
    assert.ok(closedNoFillRow, "Animate stroke-only closed rectangle readback is missing");
    const capFixtures = rows
        .filter((line) => line.startsWith("open-line-"))
        .map((line) => {
            const [tag, left, top, points, stroke] = line.split("\t");
            const cap = tag.slice("open-line-".length);
            assert.ok(points?.split(";").length >= 2, `Open-line readback has too few points: ${line}`);
            assert.equal(stroke?.split(":")[0], cap, `Animate cap readback mismatch: ${line}`);
            return { cap, left: Number(left), top: Number(top) };
        });
    assert.deepEqual(
        capFixtures.map(({ cap }) => cap),
        ["none", "round", "square"],
    );
    const curveRow = rows.find((line) => line.startsWith("open-curve\t"));
    assert.ok(curveRow, "Animate open-curve readback is missing");
    const [, curveLeft, curveTop, curveControl] = curveRow.split("\t");
    const openChainRow = rows.find((line) => line.startsWith("open-chain\t"));
    const openBranchRow = rows.find((line) => line.startsWith("open-branch\t"));
    assert.deepEqual(openChainRow?.split("\t").slice(1), ["3", "1", "6"]);
    assert.deepEqual(openBranchRow?.split("\t").slice(1), ["3", "0", "6"]);
    return {
        joins,
        alpha: { left: 450, top: 20, color: alphaColors[0] },
        closedNoFill: { left: 35, top: 280 },
        openCaps: capFixtures,
        openCurve: { left: Number(curveLeft), top: Number(curveTop), control: curveControl },
        openChain: { left: 120, top: 140, right: 320, bottom: 220, frame: FRAME_COUNT + 5 },
        openBranch: { left: 380, top: 160, right: 440, bottom: 230, frame: FRAME_COUNT + 6 },
    };
}
