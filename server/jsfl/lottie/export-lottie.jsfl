// @requires shared/export-common, lottie/contours, lottie/movie-script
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
    var output = [
        // Field order is defined by server/src/tools/lottie/protocol.ts.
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
        // Field order is defined by server/src/tools/lottie/protocol.ts.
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
                var playback = movieScriptFrame(symbolTimeline, elapsedFrame, itemKey, movieScriptPlans);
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
                        // Field order is defined by server/src/tools/lottie/protocol.ts.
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
