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
     * Extracts one eligible closed, solid rectangle contour.
     * @param shape Raw Animate shape.
     * @returns Extracted color/orientation/points or an unsupported kind.
     */
    function readRectangle(shape) {
        // unverified: Contours are read without beginEdit; confirm this remains safe in the ticket 05 real-app check.
        var contours = shape.contours;
        if (!contours || !contours.length) {
            return { kind: "open-contour" };
        }
        var contour = null;
        var solidInteriorCount = 0;
        var hasInteriorNoFill = false;
        for (var contourIndex = 0; contourIndex < contours.length; contourIndex++) {
            var candidate = contours[contourIndex];
            if (!candidate.interior) {
                continue;
            }
            if (candidate.fill && candidate.fill.style === "solid") {
                contour = candidate;
                solidInteriorCount++;
            } else if (candidate.fill && candidate.fill.style === "noFill") {
                hasInteriorNoFill = true;
            }
        }
        if (hasInteriorNoFill) {
            return { kind: "hole" };
        }
        if (solidInteriorCount > 1) {
            return { kind: "multiple-contours" };
        }
        if (solidInteriorCount !== 1) {
            return { kind: "non-solid-fill" };
        }
        var orientation = Number(contour.orientation);
        if (orientation !== 1 && orientation !== -1) {
            return { kind: "open-contour" };
        }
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
        var guard = 0;
        var curved = false;
        var hasStroke = false;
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
            if (edgeInfo.stroke && edgeInfo.stroke.style !== "noStroke") {
                hasStroke = true;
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
            points.push([Number(vertex.x), Number(vertex.y)]);
            try {
                edge = edge.getNext();
            } catch (error) {
                return { kind: "open-contour" };
            }
            edgeId = edge && edge.id;
            guard++;
            if (!edge || edgeId === undefined || guard > 64) {
                return { kind: "open-contour" };
            }
        }
        // unverified: Edge.isLine and Edge.stroke classification require real-app confirmation in ticket 05.
        if (curved) {
            return { kind: "curve" };
        }
        if (hasStroke) {
            return { kind: "stroke" };
        }
        if (points.length !== 4) {
            return { kind: "curve" };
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
        var fillColor = String(contour.fill.color);
        var rgba = /^(?:#|0x)?[0-9a-f]{6}([0-9a-f]{2})$/i.exec(fillColor);
        if (rgba && rgba[1].toLowerCase() !== "ff") {
            return { kind: "non-opaque-fill" };
        }
        // unverified: Vertex coordinates may be local or stage-relative; confirm in the ticket 05 PNG comparison.
        return { fill: fillColor, orientation: String(orientation), points: points };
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
                if (!elements) {
                    continue;
                }
                var isMask = layer.layerType === "mask" || layer.layerType === "masked";
                var isTween = layerFrame.tweenType && layerFrame.tweenType !== "none";
                for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                    var element = elements[elementIndex];
                    if (isMask) {
                        diag(frameIndex, layerName, "mask");
                    } else if (isTween) {
                        diag(frameIndex, layerName, "tween");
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
            if (shapes.length > 1) {
                for (var shapeIndex = 0; shapeIndex < shapes.length; shapeIndex++) {
                    diag(frameIndex, shapes[shapeIndex].layerName, "multiple-shapes");
                }
            } else if (shapes.length === 1) {
                var rectangle = readRectangle(shapes[0].shape);
                if (rectangle.kind) {
                    diag(frameIndex, shapes[0].layerName, rectangle.kind);
                } else {
                    var pointValues = [];
                    for (var vertexIndex = 0; vertexIndex < rectangle.points.length; vertexIndex++) {
                        pointValues.push(rectangle.points[vertexIndex][0] + "," + rectangle.points[vertexIndex][1]);
                    }
                    output.push(
                        "S|" +
                            frameIndex +
                            "|" +
                            encodeURIComponent(shapes[0].layerName) +
                            "|" +
                            rectangle.fill +
                            "|" +
                            rectangle.orientation +
                            "|" +
                            pointValues.join(";")
                    );
                }
            }
        }
        // The JSFL runner JSON-parses every result, so the line protocol travels as one JSON string.
        return serialize(output.join("\n"));
    } finally {
        timeline.currentFrame = oldFrame;
    }
})()
