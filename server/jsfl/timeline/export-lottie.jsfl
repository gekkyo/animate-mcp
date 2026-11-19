// @requires shared/export-common
(function () {
    var doc = fl.getDocumentDOM();
    if (!doc) {
        throw new Error("No active Animate document.");
    }
    var targetPathURI = doc.pathURI;
    if (!targetPathURI && !__allowUnsaved) {
        throw new Error("Save the active document before exporting Lottie.");
    }
    if (!fl.getDocumentDOM() || fl.getDocumentDOM().pathURI !== targetPathURI) {
        throw new Error("The active document changed before Lottie export started.");
    }
    var platformPath = targetPathURI ? FLfile.uriToPlatformPath(targetPathURI) : "";
    var timeline = doc.getTimeline();
    var oldFrame = timeline.currentFrame;
    var frameCount = 0;
    var layerIndex;
    for (layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
        if (timeline.layers[layerIndex].frames.length > frameCount) {
            frameCount = timeline.layers[layerIndex].frames.length;
        }
    }
    var firstFrame = __startFrame === null ? 0 : __startFrame - 1;
    var lastFrame = __endFrame === null ? frameCount - 1 : __endFrame - 1;
    if (firstFrame < 0 || firstFrame >= frameCount) {
        throw new Error("startFrame exceeds the timeline frame count (" + frameCount + ").");
    }
    if (lastFrame < 0 || lastFrame >= frameCount) {
        throw new Error("endFrame exceeds the timeline frame count (" + frameCount + ").");
    }
    if (lastFrame < firstFrame) {
        throw new Error("startFrame must be less than or equal to endFrame.");
    }
    if (lastFrame - firstFrame + 1 > 240) {
        throw new Error("Lottie export is limited to 240 frames per call.");
    }
    /**
     * Reads normalized stroke metadata from one edge.
     * @param edgeInfo Animate edge.
     * @returns Stroke metadata, or null when the edge has no stroke.
     */
    function readEdgeStroke(edgeInfo) {
        var currentStroke = edgeInfo.stroke;
        if (!currentStroke || currentStroke.style === "noStroke") {
            return null;
        }
        var thickness = Number(currentStroke.thickness);
        var miterLimit = Number(currentStroke.miterLimit);
        return {
            style: String(currentStroke.style),
            color: String(currentStroke.color).toLowerCase(),
            thickness: thickness,
            thicknessText: String(thickness),
            capType: String(currentStroke.capType),
            joinType: String(currentStroke.joinType),
            miterLimit: miterLimit,
            miterLimitText: String(miterLimit),
            alpha: currentStroke.alpha,
            alphaText: String(currentStroke.alpha)
        };
    }

    /**
     * Validates edge stroke coverage, uniformity and supported metadata.
     * @param edgeStrokes Stroke metadata read from contour half-edges.
     * @param edgeCount Number of traversed half-edges.
     * @returns The shared stroke, or an unsupported kind.
     */
    function readUniformStroke(edgeStrokes, edgeCount) {
        if (!edgeStrokes.length) {
            return { stroke: null };
        }
        if (edgeStrokes.length !== edgeCount) {
            return { kind: "mixed-stroke" };
        }
        var firstStroke = edgeStrokes[0];
        for (var strokeIndex = 1; strokeIndex < edgeStrokes.length; strokeIndex++) {
            var comparedStroke = edgeStrokes[strokeIndex];
            if (
                firstStroke.style !== comparedStroke.style ||
                firstStroke.color !== comparedStroke.color ||
                firstStroke.thicknessText !== comparedStroke.thicknessText ||
                firstStroke.capType !== comparedStroke.capType ||
                firstStroke.joinType !== comparedStroke.joinType ||
                firstStroke.miterLimitText !== comparedStroke.miterLimitText ||
                firstStroke.alphaText !== comparedStroke.alphaText
            ) {
                return { kind: "mixed-stroke" };
            }
        }
        if (firstStroke.style !== "solid") {
            return { kind: "non-solid-stroke" };
        }
        if (firstStroke.alpha !== undefined && Number(firstStroke.alpha) !== 100 && Number(firstStroke.alpha) !== 1) {
            return { kind: "non-opaque-stroke" };
        }
        if (
            !isFinite(firstStroke.thickness) ||
            firstStroke.thickness <= 0 ||
            (firstStroke.capType !== "none" && firstStroke.capType !== "round" && firstStroke.capType !== "square") ||
            (firstStroke.joinType !== "miter" && firstStroke.joinType !== "round" && firstStroke.joinType !== "bevel") ||
            !isFinite(firstStroke.miterLimit) ||
            firstStroke.miterLimit <= 0
        ) {
            return { kind: "non-solid-stroke" };
        }
        return {
            stroke: {
                color: firstStroke.color,
                thickness: firstStroke.thickness,
                capType: firstStroke.capType,
                joinType: firstStroke.joinType,
                miterLimit: firstStroke.miterLimit
            }
        };
    }

    /**
     * Reconstructs open contours as chains split at branch vertices.
     * @param contours Animate open contours.
     * @returns Extracted paths or an unsupported kind.
     */
    function readOpenContours(contours) {
        var edges = [];
        var edgeIndexes = {};
        var vertices = {};
        var edgeStrokes = [];
        var halfEdgeCount = 0;
        for (var contourIndex = 0; contourIndex < contours.length; contourIndex++) {
            var contour = contours[contourIndex];
            var halfEdge;
            try {
                halfEdge = contour.getHalfEdge();
            } catch (error) {
                return { kind: "open-contour" };
            }
            if (!halfEdge || typeof halfEdge.getNext !== "function" || typeof halfEdge.getVertex !== "function") {
                return { kind: "open-contour" };
            }
            var firstId = halfEdge.id;
            var currentId = null;
            var guard = 0;
            while (String(currentId) !== String(firstId)) {
                var info;
                var vertex;
                try {
                    info = halfEdge.getEdge();
                    vertex = halfEdge.getVertex();
                } catch (error) {
                    return { kind: "open-contour" };
                }
                if (!info || info.id === undefined || !vertex || !isFinite(vertex.x) || !isFinite(vertex.y)) {
                    return { kind: "open-contour" };
                }
                var start;
                var control;
                var end;
                try {
                    start = info.getControl(0);
                    control = info.getControl(1);
                    end = info.getControl(2);
                } catch (error) {
                    return { kind: info.isLine === 0 ? "curve" : "open-contour" };
                }
                if (
                    !start || !control || !end ||
                    !isFinite(start.x) || !isFinite(start.y) ||
                    !isFinite(control.x) || !isFinite(control.y) ||
                    !isFinite(end.x) || !isFinite(end.y)
                ) {
                    return { kind: info.isLine === 0 ? "curve" : "open-contour" };
                }
                var a = [Number(start.x), Number(start.y)];
                var b = [Number(end.x), Number(end.y)];
                var c = [Number(control.x), Number(control.y)];
                var curved = info.isLine === 0;
                var keyA = "$" + a[0] + "," + a[1];
                var keyB = "$" + b[0] + "," + b[1];
                var vertexKey = "$" + Number(vertex.x) + "," + Number(vertex.y);
                if (vertexKey !== keyA && vertexKey !== keyB) {
                    return { kind: curved ? "curve" : "open-contour" };
                }
                vertices[keyA] = a;
                vertices[keyB] = b;
                var edgeKey = "$" + info.id;
                var edgeIndex = edgeIndexes[edgeKey];
                if (edgeIndex === undefined) {
                    edgeIndex = edges.length;
                    edgeIndexes[edgeKey] = edgeIndex;
                    edges.push({
                        a: a,
                        b: b,
                        keyA: keyA,
                        keyB: keyB,
                        control: c,
                        curved: curved,
                        seenA: false,
                        seenB: false,
                        halfEdges: 0
                    });
                }
                var graphEdge = edges[edgeIndex];
                if (
                    graphEdge.curved !== curved ||
                    !((graphEdge.keyA === keyA && graphEdge.keyB === keyB) ||
                        (graphEdge.keyA === keyB && graphEdge.keyB === keyA)) ||
                    (curved && (graphEdge.control[0] !== c[0] || graphEdge.control[1] !== c[1]))
                ) {
                    return { kind: curved || graphEdge.curved ? "curve" : "open-contour" };
                }
                if (vertexKey === graphEdge.keyA) {
                    graphEdge.seenA = true;
                } else {
                    graphEdge.seenB = true;
                }
                graphEdge.halfEdges++;
                halfEdgeCount++;
                var edgeStroke = readEdgeStroke(info);
                if (edgeStroke) {
                    edgeStrokes.push(edgeStroke);
                }
                try {
                    halfEdge = halfEdge.getNext();
                } catch (error) {
                    return { kind: "open-contour" };
                }
                currentId = halfEdge && halfEdge.id;
                if (!halfEdge || currentId === undefined || ++guard > 4096) {
                    return { kind: guard > 4096 ? "too-many-edges" : "open-contour" };
                }
            }
        }
        var vertexCount = 0;
        for (var vertexKey in vertices) {
            if (vertices.hasOwnProperty(vertexKey)) {
                vertexCount++;
            }
        }
        if (edges.length + contours.length !== vertexCount) {
            return { kind: "open-contour" };
        }
        for (var edgeCheck = 0; edgeCheck < edges.length; edgeCheck++) {
            if (!edges[edgeCheck].seenA || !edges[edgeCheck].seenB || edges[edgeCheck].halfEdges !== 2) {
                return { kind: edges[edgeCheck].curved ? "curve" : "open-contour" };
            }
        }
        var strokeResult = readUniformStroke(edgeStrokes, halfEdgeCount);
        if (strokeResult.kind) {
            return { kind: strokeResult.kind };
        }
        if (!strokeResult.stroke) {
            return { skip: true };
        }
        var stroke = strokeResult.stroke;
        var adjacency = {};
        for (var edgeIndex = 0; edgeIndex < edges.length; edgeIndex++) {
            var item = edges[edgeIndex];
            (adjacency[item.keyA] || (adjacency[item.keyA] = [])).push(edgeIndex);
            (adjacency[item.keyB] || (adjacency[item.keyB] = [])).push(edgeIndex);
        }
        var visited = {};
        var paths = [];
        for (var branchVertexKey in adjacency) {
            if (!adjacency.hasOwnProperty(branchVertexKey) || adjacency[branchVertexKey].length === 2) {
                continue;
            }
            for (var branchEdgeIndex = 0; branchEdgeIndex < adjacency[branchVertexKey].length; branchEdgeIndex++) {
                var chain = [];
                var fromKey = branchVertexKey;
                var nextEdgeIndex = adjacency[branchVertexKey][branchEdgeIndex];
                while (!visited["$" + nextEdgeIndex]) {
                    visited["$" + nextEdgeIndex] = true;
                    var chainEdge = edges[nextEdgeIndex];
                    var toKey = chainEdge.keyA === fromKey ? chainEdge.keyB : chainEdge.keyA;
                    chain.push({ edge: chainEdge, from: fromKey, to: toKey });
                    fromKey = toKey;
                    if (adjacency[fromKey].length !== 2) {
                        break;
                    }
                    var pair = adjacency[fromKey];
                    nextEdgeIndex = pair[0] === nextEdgeIndex ? pair[1] : pair[0];
                }
                if (chain.length) {
                    var startPoint = vertices[chain[0].from];
                    var points = [[startPoint[0], startPoint[1], startPoint[0], startPoint[1], startPoint[0], startPoint[1]]];
                    for (var chainIndex = 0; chainIndex < chain.length; chainIndex++) {
                        var segment = chain[chainIndex];
                        var segmentEdge = segment.edge;
                        var endPoint = vertices[segment.to];
                        var segmentControl = segmentEdge.curved ? segmentEdge.control : points[points.length - 1];
                        points[points.length - 1][4] = segmentControl[0];
                        points[points.length - 1][5] = segmentControl[1];
                        points.push([
                            endPoint[0], endPoint[1],
                            segmentEdge.curved ? segmentEdge.control[0] : endPoint[0],
                            segmentEdge.curved ? segmentEdge.control[1] : endPoint[1],
                            endPoint[0], endPoint[1]
                        ]);
                    }
                    paths.push({ fill: "", stroke: stroke, orientation: "open", closed: false, points: points });
                }
            }
        }
        for (var cycleEdge = 0; cycleEdge < edges.length; cycleEdge++) {
            if (!visited["$" + cycleEdge]) {
                return { kind: "open-contour" };
            }
        }
        return { paths: paths };
    }

    /**
     * Classifies a non-shape Animate element for the diagnostic output.
     * @param element Animate element.
     * @returns Element kind for the Lottie diagnostic.
     */
    function elementKind(element) {
        if (element.elementType === "text") {
            return "text";
        }
        if (element.isGroup || element.elementType === "group") {
            return "group";
        }
        if (element.isDrawingObject) {
            return "drawing-object";
        }
        if (element.elementType === "instance" || element.instanceType === "symbol") {
            var libraryItem = element.libraryItem;
            if (libraryItem && libraryItem.itemType === "bitmap") {
                return "image";
            }
            if (libraryItem && libraryItem.itemType === "sound") {
                return "audio";
            }
            return "symbol";
        }
        return String(element.elementType || element.instanceType || "unsupported");
    }
    /**
     * Extracts one contour with an optional fill and uniform solid stroke.
     * @param shape Raw Animate shape.
     * @returns Extracted fill/stroke/orientation/points or an unsupported kind.
     */
    function readRectangle(shape) {
        var contours = shape.contours;
        if (!contours || !contours.length) {
            return { kind: "open-contour" };
        }
        var allOpen = true;
        for (var openIndex = 0; openIndex < contours.length; openIndex++) {
            if (contours[openIndex].interior) {
                allOpen = false;
                break;
            }
        }
        if (allOpen) {
            return readOpenContours(contours);
        }
        var contour = null;
        var solidInteriorCount = 0;
        var interiorNoFillContours = [];
        for (var contourIndex = 0; contourIndex < contours.length; contourIndex++) {
            var candidate = contours[contourIndex];
            if (!candidate.interior) {
                continue;
            }
            if (candidate.fill && candidate.fill.style === "solid") {
                contour = candidate;
                solidInteriorCount++;
            } else if (candidate.fill && candidate.fill.style === "noFill") {
                interiorNoFillContours.push(candidate);
            }
        }
        if (solidInteriorCount && interiorNoFillContours.length) {
            return { kind: "hole" };
        }
        if (solidInteriorCount > 1) {
            return { kind: "multiple-contours" };
        }
        if (!solidInteriorCount && interiorNoFillContours.length > 1) {
            return { kind: "multiple-contours" };
        }
        if (!solidInteriorCount && interiorNoFillContours.length === 1) {
            contour = interiorNoFillContours[0];
        }
        if (!contour) {
            return { kind: "non-solid-fill" };
        }
        var orientation = Number(contour.orientation);
        var edge;
        try {
            edge = contour.getHalfEdge();
        } catch (error) {
            return { kind: "open-contour" };
        }
        if (!edge || typeof edge.getVertex !== "function" || typeof edge.getNext !== "function") {
            return { kind: "open-contour" };
        }
        var firstEdgeId = edge.id;
        if (firstEdgeId === undefined) {
            return { kind: "open-contour" };
        }
        var edgeId = null;
        var points = [];
        var curveEnds = [];
        var guard = 0;
        var curved = false;
        var edgeCount = 0;
        var edgeStrokes = [];
        while (String(edgeId) !== String(firstEdgeId)) {
            var edgeInfo;
            try {
                edgeInfo = edge.getEdge();
            } catch (error) {
                return { kind: "open-contour" };
            }
            if (!edgeInfo) {
                return { kind: "open-contour" };
            }
            if (edgeInfo.isLine === 0) {
                curved = true;
            }
            // Real Animate returns a Stroke object even for stroke-less edges; "noStroke" is its empty style.
            edgeCount++;
            var edgeStroke = readEdgeStroke(edgeInfo);
            if (edgeStroke) {
                edgeStrokes.push(edgeStroke);
            }
            var vertex;
            try {
                vertex = edge.getVertex();
            } catch (error) {
                return { kind: "open-contour" };
            }
            if (!vertex || !isFinite(vertex.x) || !isFinite(vertex.y)) {
                return { kind: "non-finite-contour" };
            }
            var point = [Number(vertex.x), Number(vertex.y)];
            if (edgeInfo.isLine === 0) {
                var controlStart;
                var control;
                var controlEnd;
                try {
                    controlStart = edgeInfo.getControl(0);
                    control = edgeInfo.getControl(1);
                    controlEnd = edgeInfo.getControl(2);
                } catch (error) {
                    return { kind: "curve" };
                }
                if (
                    !controlStart || !control || !controlEnd ||
                    !isFinite(controlStart.x) || !isFinite(controlStart.y) ||
                    !isFinite(control.x) || !isFinite(control.y) ||
                    !isFinite(controlEnd.x) || !isFinite(controlEnd.y)
                ) {
                    return { kind: "curve" };
                }
                point.push(Number(control.x), Number(control.y));
                curveEnds.push([
                    points.length,
                    Number(controlStart.x),
                    Number(controlStart.y),
                    Number(controlEnd.x),
                    Number(controlEnd.y)
                ]);
            }
            points.push(point);
            try {
                edge = edge.getNext();
            } catch (error) {
                return { kind: "open-contour" };
            }
            edgeId = edge && edge.id;
            if (!edge) {
                return { kind: "open-contour" };
            }
            guard++;
            if (guard > 4096) {
                return { kind: "too-many-edges" };
            }
            if (edgeId === undefined) {
                return { kind: "open-contour" };
            }
        }
        if (orientation !== 1 && orientation !== -1) {
            return { kind: "open-contour" };
        }
        if (curved && points.length < 2) {
            return { kind: "curve" };
        }
        for (var curveIndex = 0; curveIndex < curveEnds.length; curveIndex++) {
            var curveEnd = curveEnds[curveIndex];
            var previousPoint = points[(curveEnd[0] + points.length - 1) % points.length];
            if (
                curveEnd[1] !== points[curveEnd[0]][0] ||
                curveEnd[2] !== points[curveEnd[0]][1] ||
                curveEnd[3] !== previousPoint[0] ||
                curveEnd[4] !== previousPoint[1]
            ) {
                return { kind: "curve" };
            }
        }
        var strokeResult = readUniformStroke(edgeStrokes, edgeCount);
        if (strokeResult.kind) {
            return { kind: strokeResult.kind };
        }
        var stroke = strokeResult.stroke;
        var fillColor = contour.fill && contour.fill.style === "solid" ? String(contour.fill.color) : "";
        if (!stroke && !fillColor) {
            return { skip: true };
        }
        if (!curved && points.length !== 4) {
            return { kind: "curve" };
        }
        if (curved) {
            return { fill: fillColor, stroke: stroke, orientation: String(orientation), closed: true, points: points };
        }
        var minX = points[0][0];
        var maxX = points[0][0];
        var minY = points[0][1];
        var maxY = points[0][1];
        var cornerKeys = {};
        for (var pointIndex = 0; pointIndex < points.length; pointIndex++) {
            minX = Math.min(minX, points[pointIndex][0]);
            maxX = Math.max(maxX, points[pointIndex][0]);
            minY = Math.min(minY, points[pointIndex][1]);
            maxY = Math.max(maxY, points[pointIndex][1]);
            cornerKeys["$" + points[pointIndex][0] + "," + points[pointIndex][1]] = true;
        }
        if (
            maxX <= minX ||
            maxY <= minY ||
            !cornerKeys["$" + minX + "," + minY] ||
            !cornerKeys["$" + maxX + "," + minY] ||
            !cornerKeys["$" + maxX + "," + maxY] ||
            !cornerKeys["$" + minX + "," + maxY]
        ) {
            return { kind: "non-rectangle" };
        }
        return { fill: fillColor, stroke: stroke, orientation: String(orientation), closed: true, points: points };
    }
    var output = [
        "META|" +
            encodeURIComponent(platformPath) +
            "|" +
            encodeURIComponent(doc.name || "Untitled") +
            "|" +
            doc.frameRate +
            "|" +
            doc.width +
            "|" +
            doc.height +
            "|" +
            frameCount +
            "|" +
            firstFrame +
            "|" +
            lastFrame
    ];
    /**
     * Records one skipped-content diagnostic row.
     * @param frameIndex Zero-based timeline frame.
     * @param layerName Layer name.
     * @param kind Unsupported content kind.
     */
    function diag(frameIndex, layerName, kind) {
        output.push("D|" + frameIndex + "|" + encodeURIComponent(layerName) + "|" + kind);
    }
    /**
     * Tells whether an element is a raw shape that readRectangle can inspect.
     * @param element Animate element.
     * @returns True for raw shape elements; false for groups, text and instances.
     */
    function isRawShape(element) {
        if (
            element.isGroup ||
            element.elementType === "group" ||
            element.elementType === "text" ||
            element.elementType === "instance" ||
            element.instanceType === "symbol"
        ) {
            return false;
        }
        return !!(element.contours || (element.shape && element.shape.contours));
    }
    var enteredSymbolItems = {};
    var movieScriptPlans = {};
    /**
     * Simulates a MovieClip playhead from its exposure start through the requested parent frame.
     * @param symbolTimeline MovieClip timeline.
     * @param elapsedFrame Frames since the instance appeared in its parent timeline.
     * @param itemKey Library item key for one-export script parsing cache.
     * @returns Inner frame, or frame-script when a statement/target/cycle is unsupported.
     */
    function movieScriptFrame(symbolTimeline, elapsedFrame, itemKey) {
        var length = symbolTimeline.frameCount || 1;
        var plan = movieScriptPlans[itemKey];
        if (!plan) {
            var scripts = [];
            var jump = [];
            // Parse every keyframe before playback so an unreachable unsupported statement still falls back for the whole symbol.
            for (var layerIndex = 0; layerIndex < symbolTimeline.layers.length; layerIndex++) {
                var frames = symbolTimeline.layers[layerIndex].frames;
                for (var scriptFrame = 0; scriptFrame < frames.length; scriptFrame++) {
                    var frame = frames[scriptFrame];
                    if (!frame || frame.startFrame !== scriptFrame || !frame.actionScript) continue;
                    var source = String(frame.actionScript)
                        .replace(/\/\*[\s\S]*?\*\//g, "")
                        .replace(/\/\/[^\r\n]*/g, "");
                    while (/\S/.test(source)) {
                        var statement = /^\s*(?:this\.)?(stop|play|gotoAndPlay|gotoAndStop)\s*\(\s*(?:([0-9]+)|"([^"\\]*)"|'([^'\\]*)')?\s*\)[ \t]*(?:;|\r?\n|$)/.exec(source);
                        if (!statement) return movieScriptPlans[itemKey] = { kind: "frame-script" };
                        source = source.slice(statement[0].length);
                        var action = statement[1];
                        // Animate's engine returns "" (not undefined) for unmatched groups; test truthiness.
                        var hasArgument = !!(statement[2] || statement[3] || statement[4]);
                        if ((action === "stop" || action === "play") ? hasArgument : !hasArgument) {
                            return movieScriptPlans[itemKey] = { kind: "frame-script" };
                        }
                        var target = -1;
                        if (action === "gotoAndPlay" || action === "gotoAndStop") {
                            if (statement[2]) {
                                target = Number(statement[2]) - 1;
                            } else {
                                var label = statement[3] || statement[4];
                                for (var labelLayer = 0; labelLayer < symbolTimeline.layers.length; labelLayer++) {
                                    var labelFrames = symbolTimeline.layers[labelLayer].frames;
                                    for (var labelFrame = 0; labelFrame < labelFrames.length; labelFrame++) {
                                        if (labelFrames[labelFrame] && labelFrames[labelFrame].startFrame === labelFrame &&
                                            labelFrames[labelFrame].labelType === "name" && labelFrames[labelFrame].name === label) {
                                            target = labelFrame;
                                            break;
                                        }
                                    }
                                    if (target >= 0) break;
                                }
                            }
                            if (!isFinite(target) || target < 0 || target >= length) {
                                return movieScriptPlans[itemKey] = { kind: "frame-script" };
                            }
                            if (jump[scriptFrame] === undefined) jump[scriptFrame] = target;
                        }
                        (scripts[scriptFrame] || (scripts[scriptFrame] = [])).push({ action: action, target: target });
                    }
                }
            }
            for (var startFrame = 0; startFrame < length; startFrame++) {
                var followed = startFrame;
                for (var hop = 0; jump[followed] !== undefined; hop++) {
                    if (hop >= length) return movieScriptPlans[itemKey] = { kind: "frame-script" };
                    followed = jump[followed];
                }
            }
            plan = movieScriptPlans[itemKey] = { scripts: scripts, jump: jump };
        }
        if (plan.kind) return plan;
        var scripts = plan.scripts;
        var current = 0;
        var playing = true;
        for (var tick = 0; tick <= elapsedFrame; tick++) {
            var entered = tick === 0;
            if (tick > 0 && playing) {
                current = (current + 1) % length;
                entered = true;
            }
            while (entered) {
                entered = false;
                var commands = scripts[current] || [];
                for (var commandIndex = 0; commandIndex < commands.length; commandIndex++) {
                    var command = commands[commandIndex];
                    var action = command.action;
                    if (action === "stop" || action === "play") {
                        playing = action === "play";
                    } else {
                        current = command.target;
                        playing = action === "gotoAndPlay";
                        entered = true;
                        break;
                    }
                }
            }
        }
        return { frame: current };
    }
    /**
     * Extracts supported rectangles from one symbol instance.
     * @param instance Animate symbol instance.
     * @param parentFrame Parent timeline frame.
     * @param elapsedFrame Frames elapsed since this layer exposure began.
     * @param layerName Parent layer name.
     * @param parentMatrix Composed ancestor transform, or null on the stage.
     * @returns Extracted shapes and diagnostics.
     */
    function readSymbol(instance, parentFrame, elapsedFrame, layerName, parentMatrix) {
        var item = instance.libraryItem;
        if (!item) {
            diag(parentFrame, layerName, "nested-symbol");
            return [];
        }
        var symbolType = String(instance.symbolType || item.itemType);
        if ((symbolType !== "graphic" && symbolType !== "movie clip") || !item.timeline) {
            diag(parentFrame, layerName, "nested-symbol");
            return [];
        }
        if (instance.colorMode && instance.colorMode !== "none") {
            diag(parentFrame, layerName, "color-effect");
            return [];
        }
        var matrix;
        try {
            matrix = instance.matrix;
            if (!matrix) {
                throw new Error("invalid matrix");
            }
            if (parentMatrix) {
                matrix = {
                    a: parentMatrix.a * matrix.a + parentMatrix.c * matrix.b,
                    b: parentMatrix.b * matrix.a + parentMatrix.d * matrix.b,
                    c: parentMatrix.a * matrix.c + parentMatrix.c * matrix.d,
                    d: parentMatrix.b * matrix.c + parentMatrix.d * matrix.d,
                    tx: parentMatrix.a * matrix.tx + parentMatrix.c * matrix.ty + parentMatrix.tx,
                    ty: parentMatrix.b * matrix.tx + parentMatrix.d * matrix.ty + parentMatrix.ty
                };
            }
            if (!isFinite(matrix.a) || !isFinite(matrix.b) || !isFinite(matrix.c) ||
                !isFinite(matrix.d) || !isFinite(matrix.tx) || !isFinite(matrix.ty)) {
                throw new Error("invalid composed matrix");
            }
            // Animate's scaleX=0 readback is a small nonzero matrix value, not exact zero.
            if (Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) <= 0.0001) {
                throw new Error("degenerate matrix");
            }
        } catch (error) {
            diag(parentFrame, layerName, "matrix");
            return [];
        }
        var symbolTimeline = item.timeline;
        var first = symbolType === "graphic" ? Number(instance.firstFrame) : 0;
        var loop = symbolType === "graphic" ? String(instance.loop || "loop") : "loop";
        var length = symbolTimeline.frameCount || 1;
        if (!isFinite(first) || first < 0 || (loop !== "loop" && loop !== "play once" && loop !== "single frame")) {
            diag(parentFrame, layerName, "symbol");
            return [];
        }
        var innerFrame = loop === "loop"
            ? (first + elapsedFrame) % length
            : loop === "play once"
                ? Math.min(first + elapsedFrame, length - 1)
                : Math.min(first, length - 1);
        try {
            var itemKey = "$" + item.name;
            if (!enteredSymbolItems[itemKey]) {
                doc.library.editItem(item.name);
                doc.exitEditMode();
                enteredSymbolItems[itemKey] = true;
            }
            symbolTimeline = item.timeline;
            if (symbolType === "movie clip") {
                var playback = movieScriptFrame(symbolTimeline, elapsedFrame, itemKey);
                if (playback.kind) {
                    diag(parentFrame, layerName, playback.kind);
                } else {
                    innerFrame = playback.frame;
                }
            }
            var extracted = [];
            for (var symbolLayer = 0; symbolLayer < symbolTimeline.layers.length; symbolLayer++) {
                var frame = symbolTimeline.layers[symbolLayer].frames[innerFrame];
                var elements = frame ? frame.elements : null;
                if (!elements) {
                    continue;
                }
                var symbolLayerInfo = symbolTimeline.layers[symbolLayer];
                var isMask = symbolLayerInfo.layerType === "mask" || symbolLayerInfo.layerType === "masked";
                var isTween = frame.tweenType && frame.tweenType !== "none";
                for (var symbolElement = elements.length - 1; symbolElement >= 0; symbolElement--) {
                    var child = elements[symbolElement];
                    if (isMask) {
                        diag(parentFrame, layerName, "mask");
                    } else if (isTween) {
                        diag(parentFrame, layerName, "tween");
                    } else if (child.elementType === "instance" && child.instanceType === "symbol") {
                        var childElapsed = innerFrame - Number(frame.startFrame || 0);
                        var descendants = readSymbol(child, parentFrame, childElapsed, layerName, matrix);
                        for (var descendantIndex = 0; descendantIndex < descendants.length; descendantIndex++) {
                            extracted.push(descendants[descendantIndex]);
                        }
                    } else if (isRawShape(child)) {
                        var rectangle = readRectangle(child.contours ? child : child.shape);
                        if (rectangle.kind) {
                            diag(parentFrame, layerName, rectangle.kind);
                        } else if (rectangle.skip) {
                            continue;
                        } else {
                            var paths = rectangle.paths || [rectangle];
                            for (var pathIndex = 0; pathIndex < paths.length; pathIndex++) {
                                for (var point = 0; point < paths[pathIndex].points.length; point++) {
                                    var rawPoint = paths[pathIndex].points[point];
                                    var transformed = [matrix.a * rawPoint[0] + matrix.c * rawPoint[1] + matrix.tx,
                                        matrix.b * rawPoint[0] + matrix.d * rawPoint[1] + matrix.ty];
                                    if (rawPoint.length > 2) {
                                        for (var coordinate = 2; coordinate < rawPoint.length; coordinate += 2) {
                                            var controlX = rawPoint[coordinate];
                                            var controlY = rawPoint[coordinate + 1];
                                            transformed.push(matrix.a * controlX + matrix.c * controlY + matrix.tx,
                                                matrix.b * controlX + matrix.d * controlY + matrix.ty);
                                        }
                                    }
                                    paths[pathIndex].points[point] = transformed;
                                }
                            }
                            if (paths[0].stroke) {
                                var scaleX = Math.sqrt(matrix.a * matrix.a + matrix.b * matrix.b);
                                var scaleY = Math.sqrt(matrix.c * matrix.c + matrix.d * matrix.d);
                                var dot = matrix.a * matrix.c + matrix.b * matrix.d;
                                var scaleTolerance = 0.0001 * Math.max(1, scaleX, scaleY);
                                if (
                                    Math.abs(scaleX - scaleY) > scaleTolerance ||
                                    Math.abs(dot) > scaleTolerance * Math.max(1, scaleX, scaleY)
                                ) {
                                    diag(parentFrame, layerName, "matrix");
                                    continue;
                                }
                                // open paths share one stroke object.
                                paths[0].stroke.thickness *= Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c));
                            }
                            extracted.push({ layerName: layerName, rectangle: rectangle });
                        }
                    } else {
                        diag(parentFrame, layerName, elementKind(child));
                    }
                }
            }
            return extracted;
        } catch (error) {
            diag(parentFrame, layerName, "symbol");
            return [];
        }
    }
    try {
        for (var frameIndex = firstFrame; frameIndex <= lastFrame; frameIndex++) {
            if (!fl.getDocumentDOM() || fl.getDocumentDOM().pathURI !== targetPathURI) {
                throw new Error("The active document changed during Lottie export.");
            }
            timeline.currentFrame = frameIndex;
            var shapes = [];
            for (layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
                var layer = timeline.layers[layerIndex];
                var layerName = String(layer.name || "Layer " + layerIndex);
                var layerFrame = layer.frames[frameIndex];
                var elements = layerFrame ? layerFrame.elements : null;
                if (layerFrame && layerFrame.startFrame === frameIndex && /\S/.test(String(layerFrame.actionScript || ""))) {
                    diag(frameIndex, layerName, "frame-script");
                }
                if (!elements) {
                    continue;
                }
                var isMask = layer.layerType === "mask" || layer.layerType === "masked";
                var isTween = layerFrame.tweenType && layerFrame.tweenType !== "none";
                for (var elementIndex = elements.length - 1; elementIndex >= 0; elementIndex--) {
                    var element = elements[elementIndex];
                    if (isMask) {
                        diag(frameIndex, layerName, "mask");
                    } else if (isTween) {
                        diag(frameIndex, layerName, "tween");
                    } else if (element.elementType === "instance" && element.instanceType === "symbol") {
                        var elapsedFrame = frameIndex - Number(layerFrame.startFrame || 0);
                        var expanded = readSymbol(element, frameIndex, elapsedFrame, layerName, null);
                        for (var expandedIndex = 0; expandedIndex < expanded.length; expandedIndex++) {
                            shapes.push({ shape: null, layerName: expanded[expandedIndex].layerName,
                                rectangle: expanded[expandedIndex].rectangle });
                        }
                    } else if (isRawShape(element)) {
                        shapes.push({
                            shape: element.contours ? element : element.shape,
                            layerName: layerName
                        });
                    } else {
                        diag(frameIndex, layerName, elementKind(element));
                    }
                }
            }
            for (var shapeIndex = 0; shapeIndex < shapes.length; shapeIndex++) {
                var rectangle = shapes[shapeIndex].rectangle || readRectangle(shapes[shapeIndex].shape);
                if (rectangle.kind) {
                    diag(frameIndex, shapes[shapeIndex].layerName, rectangle.kind);
                } else if (rectangle.skip) {
                    continue;
                } else {
                    var outputPaths = rectangle.paths || [rectangle];
                    for (var outputPathIndex = 0; outputPathIndex < outputPaths.length; outputPathIndex++) {
                        var outputPath = outputPaths[outputPathIndex];
                        var pointValues = [];
                        for (var vertexIndex = 0; vertexIndex < outputPath.points.length; vertexIndex++) {
                            pointValues.push(outputPath.points[vertexIndex].join(","));
                        }
                        output.push(
                            "S|" +
                                frameIndex +
                                "|" +
                                shapeIndex +
                                "|" +
                                encodeURIComponent(shapes[shapeIndex].layerName) +
                                "|" +
                                (outputPath.fill || "") +
                                "|" +
                                (outputPath.closed ? outputPath.orientation : "open") +
                                "|" +
                                pointValues.join(";") +
                                "|" +
                                (outputPath.stroke ? outputPath.stroke.color : "") +
                                "|" +
                                (outputPath.stroke ? outputPath.stroke.thickness : "") +
                                "|" +
                                (outputPath.stroke ? outputPath.stroke.capType : "") +
                                "|" +
                                (outputPath.stroke ? outputPath.stroke.joinType : "") +
                                "|" +
                                (outputPath.stroke ? outputPath.stroke.miterLimit : "") +
                                "|" +
                                outputPathIndex
                        );
                    }
                }
            }
        }
        // The JSFL runner JSON-parses every result, so the line protocol travels as one JSON string.
        return serialize(output.join("\n"));
    } finally {
        timeline.currentFrame = oldFrame;
    }
})()
