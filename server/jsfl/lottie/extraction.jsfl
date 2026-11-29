// @requires lottie/contours, lottie/tween-group, lottie/symbol, lottie/scope, lottie/diagnostics, lottie/rows, lottie/hoist, lottie/mask
/**
 * Tells whether a shape matrix is a pure translation (the only DOMShape matrix the live
 * auto-created Graphic evidence covers).
 * @param matrix Animate DOMShape matrix.
 * @returns True for a finite translation with an identity linear part.
 */
function isTranslationMatrix(matrix) {
    if (!matrix) return true;
    var names = ["a", "b", "c", "d", "tx", "ty"];
    for (var index = 0; index < names.length; index++) {
        if (!isFinite(matrix[names[index]])) return false;
    }
    return Math.abs(matrix.a - 1) <= 1e-6 && Math.abs(matrix.b) <= 1e-6 &&
        Math.abs(matrix.c) <= 1e-6 && Math.abs(matrix.d - 1) <= 1e-6;
}

/**
 * Extracts supported rectangles from one symbol instance.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Animate symbol instance.
 * @param parentFrame Parent timeline frame.
 * @param elapsedFrame Frames elapsed since this layer exposure began.
 * @param layerName Parent layer name.
 * @param parentMatrix Composed ancestor transform, or null for local coordinates.
 * @param localOnly Whether to retain symbol-local vertices.
 * @param matrixOverride Live Motion frame matrix, or undefined for the element's own matrix.
 * @param alphaOverride Live Motion frame alpha or a converted Classic alpha frame, or undefined for the element's own alpha.
 * @param parentAlpha Product of the flattened ancestors' alphas (0-100).
 * @returns Extracted shapes and diagnostics.
 */
function readSymbol(state, instance, parentFrame, elapsedFrame, layerName, parentMatrix, localOnly, matrixOverride,
    alphaOverride, parentAlpha) {
    var hoistPlan = state.hoistPlan, motionAlphas = state.motionAlphas, motionMatrices = state.motionMatrices,
        movieScriptPlans = state.movieScriptPlans, classicAlphas = state.classicAlphas;
    var item = instance.libraryItem;
    if (!item) {
        diag(state, parentFrame, layerName, "nested-symbol");
        return [];
    }
    var symbolType = instanceBehavior(instance);
    if ((symbolType !== SYMBOL_GRAPHIC && symbolType !== SYMBOL_MOVIE_CLIP) || !item.timeline) {
        diag(state, parentFrame, layerName, "nested-symbol");
        return [];
    }
    // A Motion alpha channel or a converted Classic alpha frame replaces the element's own alpha;
    // the converted frame may read colorMode "advanced", which instanceAlpha rejects on its own.
    var ownAlpha = alphaOverride !== undefined && alphaOverride !== null
        ? alphaOverride : instanceAlpha(instance);
    if (ownAlpha === null) {
        diag(state, parentFrame, layerName, "color-effect");
        return [];
    }
    var effectiveAlpha = ownAlpha * (parentAlpha === undefined ? 100 : parentAlpha) / 100;
    var matrix;
    try {
        matrix = composeInstanceMatrix(parentMatrix, matrixOverride || instance.matrix);
        if (!matrix) {
            throw new Error("invalid composed matrix");
        }
        // Animate's scaleX=0 readback is a small nonzero matrix value, not exact zero.
        if (Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) <= 0.0001) {
            throw new Error("degenerate matrix");
        }
    } catch (error) {
        diag(state, parentFrame, layerName, "matrix");
        return [];
    }
    var symbolTimeline = item.timeline;
    var playback = symbolFrame(state, instance, elapsedFrame, item, symbolTimeline, movieScriptPlans);
    if (!playback) {
        diag(state, parentFrame, layerName, "symbol");
        return [];
    }
    var innerFrame = playback.frame;
    try {
        refreshItem(state, item);
        symbolTimeline = item.timeline;
        if (symbolType === SYMBOL_MOVIE_CLIP) {
            if (playback.kind) {
                diag(state, parentFrame, layerName, playback.kind);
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
            if (!isMask && skipTweenFrame(state, frame, bakeKey(item.name, symbolLayer, innerFrame), parentFrame,
                layerName, false)) continue;
            for (var childIndex = elements.length - 1; childIndex >= 0; childIndex--) {
                var child = elements[childIndex];
                if (isMask) {
                    diag(state, parentFrame, layerName, "mask");
                } else if (symbolElement(child)) {
                    var childElapsed = innerFrame - Number(frame.startFrame || 0);
                    if (instanceBehavior(child) ===
                        SYMBOL_MOVIE_CLIP) {
                        var childKey = "$" + (child.libraryItem ? child.libraryItem.name : "");
                        // A hoisted clip is a stage row of its own, so this definition drops it.
                        if (hoistPlan[childKey] === true) continue;
                        diag(state, parentFrame, layerName, "nested-movieclip");
                    }
                    var childMotion = motionMatrices[bakeKey(item.name, symbolLayer, innerFrame)];
                    var childAlpha = classicAlphas[bakeKey(item.name, symbolLayer, innerFrame)];
                    if (childAlpha === undefined) {
                        childAlpha = motionAlphas[bakeKey(item.name, symbolLayer, innerFrame)];
                    }
                    var descendants = readSymbol(state, child, parentFrame, childElapsed, layerName, matrix, localOnly,
                        childMotion, childAlpha, effectiveAlpha);
                    for (var descendantIndex = 0; descendantIndex < descendants.length; descendantIndex++) {
                        extracted.push(descendants[descendantIndex]);
                    }
                } else if (isRawShape(child)) {
                    var rectangle = readRectangle(child.contours ? child : child.shape);
                    if (rectangle.diagnostic) {
                        diag(state, parentFrame, layerName, rectangle.diagnostic);
                    }
                    if (rectangle.kind) {
                        diag(state, parentFrame, layerName, rectangle.kind);
                    } else if (rectangle.skip) {
                        continue;
                    } else {
                        // A DOMShape matrix places the raw contours in symbol-local space; compose it
                        // with the instance matrix for stage coordinates (quirks: raw vertices are
                        // symbol-local, then transformed by the instance matrix). Only translation is
                        // live-probed; a scaling/rotating DOMShape matrix stays omitted.
                        if (child.matrix && !isTranslationMatrix(child.matrix)) {
                            diag(state, parentFrame, layerName, "matrix");
                            continue;
                        }
                        var shapeBase = localOnly ? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } : matrix;
                        var shapeMatrix = child.matrix ? composeInstanceMatrix(shapeBase, child.matrix) : shapeBase;
                        if (!shapeMatrix) {
                            diag(state, parentFrame, layerName, "matrix");
                            continue;
                        }
                        var paths = rectangle.paths || [rectangle];
                        for (var pathIndex = 0; pathIndex < paths.length; pathIndex++) {
                            for (var point = 0; point < paths[pathIndex].points.length; point++) {
                                var rawPoint = paths[pathIndex].points[point];
                                var transformed = [shapeMatrix.a * rawPoint[0] + shapeMatrix.c * rawPoint[1] + shapeMatrix.tx,
                                    shapeMatrix.b * rawPoint[0] + shapeMatrix.d * rawPoint[1] + shapeMatrix.ty];
                                if (rawPoint.length > 2) {
                                    for (var coordinate = 2; coordinate < rawPoint.length; coordinate += 2) {
                                        var controlX = rawPoint[coordinate];
                                        var controlY = rawPoint[coordinate + 1];
                                        transformed.push(
                                            shapeMatrix.a * controlX + shapeMatrix.c * controlY + shapeMatrix.tx,
                                            shapeMatrix.b * controlX + shapeMatrix.d * controlY + shapeMatrix.ty);
                                    }
                                }
                                paths[pathIndex].points[point] = transformed;
                            }
                        }
                        var gradientMatrixUnsupported = false;
                        {
                            // The contour is now in target coordinates (symbol-local for localOnly,
                            // parent otherwise); the gradient matrix takes the same shape transform.
                            for (var gradientPathIndex = 0; gradientPathIndex < paths.length; gradientPathIndex++) {
                                var gradientPath = paths[gradientPathIndex];
                                if (!gradientPath.gradient) continue;
                                var composedGradient = composeInstanceMatrix(shapeMatrix, gradientPath.gradient.matrix);
                                if (!composedGradient ||
                                    composedGradient.a * composedGradient.d - composedGradient.b * composedGradient.c <= 0 ||
                                    Math.abs(composedGradient.a * composedGradient.c + composedGradient.b * composedGradient.d) >
                                        1e-3 * Math.sqrt(composedGradient.a * composedGradient.a +
                                            composedGradient.b * composedGradient.b) *
                                            Math.sqrt(composedGradient.c * composedGradient.c +
                                            composedGradient.d * composedGradient.d)) {
                                    // A Lottie group transform cannot carry the parent shear.
                                    gradientMatrixUnsupported = true;
                                    break;
                                }
                                gradientPath.gradient.matrix = composedGradient;
                            }
                        }
                        if (gradientMatrixUnsupported) {
                            diag(state, parentFrame, layerName, "matrix");
                            continue;
                        }
                        if (paths[0].stroke && !localOnly) {
                            var scaleX = Math.sqrt(shapeMatrix.a * shapeMatrix.a + shapeMatrix.b * shapeMatrix.b);
                            var scaleY = Math.sqrt(shapeMatrix.c * shapeMatrix.c + shapeMatrix.d * shapeMatrix.d);
                            var dot = shapeMatrix.a * shapeMatrix.c + shapeMatrix.b * shapeMatrix.d;
                            var scaleTolerance = 0.0001 * Math.max(1, scaleX, scaleY);
                            if (
                                Math.abs(scaleX - scaleY) > scaleTolerance ||
                                Math.abs(dot) > scaleTolerance * Math.max(1, scaleX, scaleY)
                            ) {
                                diag(state, parentFrame, layerName, "matrix");
                                continue;
                            }
                            // open paths share one stroke object.
                            paths[0].stroke.thickness *= Math.sqrt(
                                Math.abs(shapeMatrix.a * shapeMatrix.d - shapeMatrix.b * shapeMatrix.c));
                        }
                        extracted.push({ layerName: layerName, rectangle: rectangle, alpha: effectiveAlpha });
                    }
                } else {
                    diag(state, parentFrame, layerName, elementKind(child));
                }
            }
        }
        return extracted;
    } catch (error) {
        diag(state, parentFrame, layerName, "symbol");
        return [];
    }
}

/**
 * Reads one wire scope (the stage or one symbol timeline) into output rows.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param scopeKey Scope wire key: empty for the stage, else the Library item name.
 * @param scopeTimeline Timeline to read.
 * @param from First exported scope frame.
 * @param to Last exported scope frame.
 * @param isStage Whether the scope is the stage (absolute frames and frame-script checks).
 * @param resetTo Output length to restore before each retry.
 */
function extractScope(state, scopeKey, scopeTimeline, from, to, isStage, resetTo) {
    var groupSlots = state.groupSlots, groupStarts = state.groupStarts, groupState = state.groupState,
        groupSuppress = state.groupSuppress, motionAlphaCurveFrames = state.motionAlphaCurveFrames,
        motionAlphaCurves = state.motionAlphaCurves, motionAlphas = state.motionAlphas,
        nestedDisabled = state.nestedDisabled, output = state.output,
        scopeCurveDisabled = state.scopeCurveDisabled, scopeCurveSlots = state.scopeCurveSlots,
        scopeCurves = state.scopeCurves, scopeOpacityRows = state.scopeOpacityRows,
        scopeSlots = state.scopeSlots, scopeTimelines = state.scopeTimelines, usedOrder = state.usedOrder,
        usedSymbols = state.usedSymbols;
    var retries = 0;
    var extracted = false;
    var previousTimeline = null;
    // The supported mask pair (stage only) is resolved once per scope; every retry reads
    // the same layers, and an unsupported pair keeps the existing omission and `mask` diagnostic.
    var maskPlans = readMaskPlans(state, scopeTimeline, from, to, isStage);
    // Omissions recorded before this scope stay; a discarded slot retry must roll back its own.
    var motionOmittedBaseline = state.motionOmittedCount;
    scopeTimelines[scopeMapKey(scopeKey)] = scopeTimeline;
    if (!isStage) {
        previousTimeline = scopeTimeline.currentFrame;
    }
    try {
        while (!extracted) {
            output.length = resetTo;
            state.motionOmittedCount = motionOmittedBaseline;
            state.emittedInstances = {};
            state.instanceOrigins = {};
            state.instanceProbes = {};
            state.instanceRuns = {};
            var usedCount = usedOrder.length;
            // Each masked layer's K row names that layer's frame-local sibling slot; convert merges
            // one slot across every frame, so a slot must not move onto another layer's content.
            var maskedSlots = {};
            var slots = {};
            var mapKey = scopeMapKey(scopeKey);
            scopeSlots[mapKey] = slots;
            groupSlots[mapKey] = {};
            scopeOpacityRows[mapKey] = [];
            scopeCurves[mapKey] = {};
            scopeCurveSlots[mapKey] = {};
            scopeCurveDisabled[mapKey] = {};
            // A layer that only holds content for part of the range reserves its sibling slot on
            // the frames it is blank: sibling indexes are stacking positions, so without that a
            // later layer's contour moves its index and an instance row can land on a contour's.
            var layerReserves = [];
            for (var reserveIndex = 0; reserveIndex < scopeTimeline.layers.length; reserveIndex++) {
                var reserveLayer = scopeTimeline.layers[reserveIndex], reserveContent = false, reserveBlank = false;
                for (var reserveFrame = from; reserveFrame <= to; reserveFrame++) {
                    var reserveData = reserveLayer.frames[reserveFrame];
                    if (reserveData && reserveData.elements && reserveData.elements.length) reserveContent = true;
                    else reserveBlank = true;
                }
                layerReserves[reserveIndex] = reserveContent && reserveBlank;
            }
            try {
                for (var frameIndex = from; frameIndex <= to; frameIndex++) {
                    if (!state.activeDocMatches()) {
                        throw new Error("The active document changed during Lottie export.");
                    }
                    scopeTimeline.currentFrame = frameIndex;
                    var shapes = [];
                    for (var layerIndex = 0; layerIndex < scopeTimeline.layers.length; layerIndex++) {
                        var layer = scopeTimeline.layers[layerIndex];
                        var layerName = String(layer.name || "Layer " + layerIndex);
                        // A hoisted clip takes its sibling slot where its ancestor layer sits in this
                        // frame, so its stacking stays inside that layer's band.
                        if (isStage) emitHoistLayerRuns(state, layerIndex, frameIndex, shapes);
                        var layerFrame = layer.frames[frameIndex];
                        var elements = layerFrame && layerFrame.elements && layerFrame.elements.length
                            ? layerFrame.elements
                            : null;
                        if (isStage && layerFrame && layerFrame.startFrame === frameIndex &&
                            /\S/.test(String(layerFrame.actionScript || ""))) {
                            diag(state, frameIndex, layerName, "frame-script");
                        }
                        var isMask = layer.layerType === "mask" || layer.layerType === "masked";
                        var layerMaskPlan = maskPlans[layerIndex];
                        var isMaskTarget = !!layerMaskPlan && layerMaskPlan.maskedLayer === layerIndex;
                        if (!elements) {
                            if (!isMask && layerReserves[layerIndex]) shapes.push({ skip: true });
                            continue;
                        }
                        var groupStartKey = bakeKey(scopeKey, layerIndex, frameIndex);
                        if (layer.layerType === "mask") {
                            // A supported mask contour rides on each of its masked layers' Lottie
                            // layers, so the mask layer itself has no drawable row.
                            if (layerMaskPlan) continue;
                            diag(state, frameIndex, layerName, "mask");
                            continue;
                        }
                        if (layer.layerType === "masked" && !isMaskTarget) {
                            diag(state, frameIndex, layerName, "mask");
                            continue;
                        }
                        if (groupSuppress[groupStartKey] && !groupStarts[groupStartKey]) {
                            // Keep later layers' shape slots stable: placeholders replace a grouped layer's shapes.
                            // groupSlots is set while reading the group's first exported frame, which always
                            // precedes the suppressed frames; an unusable slot cancels the group there.
                            // A preceding layer's shape count changed: placeholders would land on another
                            // layer's slot, so cancel the group and bake this layer instead.
                            if (shapes.length !== groupSlots[scopeMapKey(scopeKey)][layerIndex]) {
                                throw { exportKind: "group-slot", layer: layerIndex, detail: "slot-drift" };
                            }
                            shapes.push({ skip: true });
                            continue;
                        }
                        // A converted content span's frames legitimately read "motion"; the mask plan
                        // already read their per-frame contour, so the tween gate must not drop them.
                        if (!(isMaskTarget && layerMaskPlan.contents) &&
                            skipTweenFrame(state, layerFrame, bakeKey(scopeKey, layerIndex, frameIndex), frameIndex,
                                layerName)) continue;
                        if (groupStarts[groupStartKey]) {
                            var grouped = groupInstanceSlot(state, elements, layer, from, scopeKey, layerIndex, shapes.length);
                            if (grouped) {
                                slots[groupStartKey] = shapes.length;
                                shapes.push(grouped);
                            } else {
                                var groupShapes = [];
                                for (var groupElementIndex = elements.length - 1; groupElementIndex >= 0; groupElementIndex--) {
                                    pushElement(state, groupShapes, elements[groupElementIndex], layerName, frameIndex,
                                        layerFrame, true, scopeKey, layerIndex, groupElementIndex);
                                }
                                for (var groupShapeIndex = 0; groupShapeIndex < groupShapes.length; groupShapeIndex++) {
                                    shapes.push(groupShapes[groupShapeIndex]);
                                }
                                if (groupShapes.length === 1 && compactRectangle(groupShapes[0].rectangle)) {
                                    slots[groupStartKey] = shapes.length - 1;
                                }
                            }
                            // Stroked, open or multiple-path symbols have no group slot; suppressing their
                            // frames would emit no G row and drop the whole layer.
                            if (slots[groupStartKey] === undefined) {
                                throw { exportKind: "group-slot", layer: layerIndex, detail: "slot-geometry" };
                            }
                            groupSlots[scopeMapKey(scopeKey)][layerIndex] = slots[groupStartKey];
                            continue;
                        }
                        var maskSlotStart = shapes.length;
                        // A moving Graphic-instance content brings its own plan rectangle already in
                        // stage coordinates, so it takes the static shape-row path instead of an
                        // instance row: the mask is attached to its shape slot.
                        var maskContent = isMaskTarget && layerMaskPlan.contents
                            ? layerMaskPlan.contents[frameIndex] : null;
                        if (maskContent) {
                            shapes.push({ rectangle: maskContent, layerName: layerName, layerIndex: layerIndex });
                        } else {
                            for (var elementIndex = elements.length - 1; elementIndex >= 0; elementIndex--) {
                                pushElement(state, shapes, elements[elementIndex], layerName, frameIndex, layerFrame,
                                    false, scopeKey, layerIndex, elementIndex);
                            }
                        }
                        if (isMaskTarget) {
                            // The pair plan pins one shape on every exported frame, so this masked
                            // layer contributed exactly one sibling slot and no instance row.
                            if (maskedSlots["$" + layerIndex] === undefined) {
                                maskedSlots["$" + layerIndex] = maskSlotStart;
                            } else if (maskedSlots["$" + layerIndex] !== maskSlotStart) {
                                // A layer above changed its element count, so this slot holds another
                                // layer's content on some frame: omit this pair instead of masking it.
                                throw { exportKind: "mask-slot", layer: layerIndex };
                            }
                            // One K row per mask entry per masked slot per frame, adds first then
                            // subtracts; the row index orders one frame's entries for convert.
                            var maskSet = layerMaskPlan.contours[frameIndex];
                            var maskGroups = [
                                { mode: "a", entries: maskSet.adds },
                                { mode: "s", entries: maskSet.subtracts }
                            ];
                            var maskEntryIndex = 0, maskGroup, maskGroupIndex, maskGroupEntry, maskEntry;
                            for (maskGroupIndex = 0; maskGroupIndex < maskGroups.length; maskGroupIndex++) {
                                maskGroup = maskGroups[maskGroupIndex];
                                for (maskGroupEntry = 0; maskGroupEntry < maskGroup.entries.length; maskGroupEntry++) {
                                    maskEntry = maskGroup.entries[maskGroupEntry];
                                    output.push("K|" + frameIndex + "|" + maskSlotStart + "|" + maskEntryIndex +
                                        "|" + maskGroup.mode + "|" + maskEntry.orientation + "|" +
                                        maskPointsText(maskEntry.points));
                                    maskEntryIndex++;
                                }
                            }
                        }
                    }
                    for (var shapeIndex = 0; shapeIndex < shapes.length; shapeIndex++) {
                        var entry = shapes[shapeIndex];
                        if (entry.skip || entry.instance) continue;
                        var rectangle = entry.rectangle || readRectangle(entry.shape);
                        // A symbol descendant was already reported when its definition was read.
                        if (!entry.rectangle && rectangle.diagnostic) {
                            diag(state, frameIndex, entry.layerName, rectangle.diagnostic);
                        }
                        if (rectangle.kind) {
                            diag(state, frameIndex, entry.layerName, rectangle.kind);
                        } else if (rectangle.skip) {
                            continue;
                        } else {
                            // Matrix handling follows the kind/skip checks: a hole or multiple-contour
                            // record has no points to transform and must keep its own diagnostic.
                            if (!entry.rectangle && entry.matrix) {
                                // Only translation is live-probed, and a gradient's matrix would need
                                // the same shift; omit rather than misplace a gradient or non-rigid shape.
                                var entryPaths = rectangle.paths || [rectangle];
                                var shapeMatrixUnsupported = !isTranslationMatrix(entry.matrix);
                                for (var entryPathIndex = 0; entryPathIndex < entryPaths.length; entryPathIndex++) {
                                    if (entryPaths[entryPathIndex].gradient) shapeMatrixUnsupported = true;
                                }
                                if (shapeMatrixUnsupported || !transformContourMatrix(rectangle, entry.matrix)) {
                                    diag(state, frameIndex, entry.layerName, "matrix");
                                    continue;
                                }
                            }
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
                                        encodeURIComponent(entry.layerName) +
                                        "|" +
                                        (outputPath.gradient ? gradientWireText(outputPath.gradient) :
                                            (outputPath.fill || "")) +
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
                        // A flattened alpha (own or a Motion channel times flattened ancestors) rides
                        // on the layer opacity; a full-opacity layer needs no row. A Motion alpha curve
                        // replaces the per-frame rows inside its span (collected below for emission).
                        var entryLayer = entry.layerIndex;
                        if (entry.alpha !== undefined && entry.alpha < 100) {
                            scopeOpacityRows[mapKey].push({
                                layer: entryLayer, frame: frameIndex, slot: shapeIndex, alpha: entry.alpha
                            });
                        }
                        var curveFrameKey = bakeKey(scopeKey, entryLayer, frameIndex);
                        var curveSpanStart = motionAlphaCurveFrames[curveFrameKey];
                        if (curveSpanStart !== undefined) {
                            var curveStateKey = "$" + entryLayer + "|" + curveSpanStart;
                            var curveRecord = motionAlphaCurves[bakeKey(scopeKey, entryLayer, curveSpanStart)];
                            if (curveRecord) {
                                scopeCurves[mapKey][curveStateKey] = curveRecord;
                                var curveSlotMap = scopeCurveSlots[mapKey][curveStateKey] || {};
                                curveSlotMap["$" + shapeIndex] = true;
                                scopeCurveSlots[mapKey][curveStateKey] = curveSlotMap;
                                var sampledAlpha = motionAlphas[curveFrameKey];
                                if (entry.alpha !== undefined && sampledAlpha !== undefined &&
                                    Math.abs(entry.alpha - sampledAlpha) > 0.001) {
                                    // A flattened ancestor alpha would need a different curve; bake.
                                    scopeCurveDisabled[mapKey][curveStateKey] = true;
                                }
                            }
                        }
                    }
                }
                emitScopeSpans(state, scopeKey, slots);
                extracted = true;
            } catch (slotError) {
                if (!slotError || (slotError.exportKind !== "group-slot" && slotError.exportKind !== "nested-slot" &&
                    slotError.exportKind !== "hoist-slot" && slotError.exportKind !== "mask-slot")) {
                    throw slotError;
                }
                // A hoist-slot retry drops one clip's plan each time, so it cannot loop forever and
                // must not use up the grouped-layer retry budget.
                if (slotError.exportKind !== "hoist-slot") retries++;
                if (retries > scopeTimeline.layers.length) {
                    throw new Error("Lottie export could not bake a grouped layer after " + retries +
                        " slot retries (layer " + (slotError.layer + 1) + ", " + slotError.detail +
                        "); the slot did not stabilize.");
                }
                if (slotError.exportKind === "group-slot") {
                    cancelGroupLayer(groupState, scopeKey, slotError.layer, slotError.detail, from, to);
                } else if (slotError.exportKind === "nested-slot") {
                    nestedDisabled[bakeKey(scopeKey, slotError.layer, from)] = true;
                } else if (slotError.exportKind === "mask-slot") {
                    // One masked slot moved across frames; retry with that pair omitted and diagnosed,
                    // keeping every other pair of this scope.
                    dropMaskPair(maskPlans, slotError.layer);
                }
                // hoist-slot: emitHoistRun already dropped that clip's plan, so the retry flattens it.
                for (var addedIndex = usedOrder.length - 1; addedIndex >= usedCount; addedIndex--) {
                    delete usedSymbols["$" + usedOrder[addedIndex].name];
                    usedOrder.length = addedIndex;
                }
            }
        }
    } finally {
        if (!isStage && scopeTimeline) {
            scopeTimeline.currentFrame = previousTimeline;
        }
    }
}

/**
 * Reads one instance as an instance row for an ordinary scope frame.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Animate symbol instance.
 * @param layer Layer holding it.
 * @param frameIndex Zero-based scope frame.
 * @param from First exported scope frame.
 * @param to Last exported scope frame.
 * @param scopeKey Scope wire key.
 * @param layerIndex Zero-based scope layer index.
 * @param elementIndex Zero-based element index.
 * @param slot Sibling slot the instance occupies.
 * @param layerName Output layer name for diagnostics.
 * @returns The instance record, or null when the instance is flattened.
 */
function pushInstanceRow(state, instance, layer, frameIndex, from, to, scopeKey, layerIndex, elementIndex, slot,
    layerName) {
    var nestedDisabled = state.nestedDisabled;
    if (nestedDisabled[bakeKey(scopeKey, layerIndex, from)]) return null;
    // The stage is the only scope with an empty key; a nested MovieClip stays flattened.
    var allowMovieClip = scopeKey === "";
    if (!instanceRowEligible(state, instance, allowMovieClip)) return null;
    var run = instanceRun(state, instance, layer, layerIndex, frameIndex, from, to, allowMovieClip, scopeKey);
    if (!run) return null;
    return registerInstance(state, run.instance, scopeKey, layerIndex, elementIndex, slot,
        run.start - run.origin, run.start - from, run.end - from + 1, layerName);
}

/**
 * Appends one element to the frame's sibling list, preferring an instance row.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param shapes Frame sibling list.
 * @param element Animate element.
 * @param layerName Output layer name.
 * @param frameIndex Zero-based scope frame.
 * @param layerFrame Frame record.
 * @param localOnly Whether a symbol read keeps local coordinates.
 * @param scopeKey Scope wire key.
 * @param layerIndex Zero-based scope layer index.
 * @param elementIndex Zero-based element index.
 */
function pushElement(state, shapes, element, layerName, frameIndex, layerFrame, localOnly,
    scopeKey, layerIndex, elementIndex) {
    var hoistPlan = state.hoistPlan, motionAlphas = state.motionAlphas,
        motionCurveFrameKeys = state.motionCurveFrameKeys, motionMatrices = state.motionMatrices,
        motionTransformFrames = state.motionTransformFrames, scopeSlots = state.scopeSlots,
        classicAlphas = state.classicAlphas;
    if (!symbolElement(element)) {
        if (isRawShape(element)) {
            shapes.push({ shape: element.contours ? element : element.shape,
                matrix: scopeKey === "" ? null : (element.matrix || null),
                layerName: layerName, layerIndex: layerIndex });
        } else {
            diag(state, frameIndex, layerName, elementKind(element));
        }
        return;
    }
    var symbolType = instanceBehavior(element);
    if (symbolType === SYMBOL_MOVIE_CLIP && scopeKey !== "") {
        var clipKey = "$" + (element.libraryItem ? element.libraryItem.name : "");
        // A hoisted clip is a stage row; the definition must not also flatten its content.
        if (hoistPlan[clipKey] === true) return;
        // Otherwise it stays flattened: its inner frame follows the definition's own time, not the
        // published MovieClip's, so say so instead of drifting silently.
        diag(state, frameIndex, layerName, "nested-movieclip");
    }
    var motionMatrix = motionMatrices[bakeKey(scopeKey, layerIndex, frameIndex)];
    var motionAlpha = motionAlphas[bakeKey(scopeKey, layerIndex, frameIndex)];
    var classicAlpha = classicAlphas[bakeKey(scopeKey, layerIndex, frameIndex)];
    var transformSpan = motionTransformFrames[bakeKey(scopeKey, layerIndex, frameIndex)];
    if (motionMatrix && transformSpan !== undefined) {
        var motionInfo = motionInstanceRow(state, element, layerFor(state, scopeKey, layerIndex), frameIndex, transformSpan,
            scopeKey, layerIndex, elementIndex, shapes.length, layerName);
        if (motionInfo) {
            shapes.push({ instance: motionInfo });
            return;
        }
        // The sampling pass suppressed the bake diagnostic for a fully curved span; without an
        // instance row the frame falls back to the flatten path, so report it after all.
        if (motionCurveFrameKeys[bakeKey(scopeKey, layerIndex, frameIndex)]) {
            diag(state, frameIndex, layerName, "tween-baked", "motion");
        }
    }
    var info = motionMatrix ? null : pushInstanceRow(state, element, layerFor(state, scopeKey, layerIndex), frameIndex,
        fromFor(state, scopeKey), toFor(state, scopeKey), scopeKey, layerIndex, elementIndex, shapes.length, layerName);
    if (info) {
        // registerInstance wrote the row; the sibling slot must still be counted.
        shapes.push({ instance: info });
        return;
    }
    var elapsedFrame = frameIndex - Number(layerFrame.startFrame || 0);
    var descendants = readSymbol(state, element, frameIndex, elapsedFrame, layerName, null, localOnly, motionMatrix,
        classicAlpha !== undefined ? classicAlpha : motionAlpha, 100);
    var slot = shapes.length;
    for (var descendantIndex = 0; descendantIndex < descendants.length; descendantIndex++) {
        shapes.push({ instance: null, layerName: descendants[descendantIndex].layerName,
            rectangle: descendants[descendantIndex].rectangle, alpha: descendants[descendantIndex].alpha,
            layerIndex: layerIndex });
    }
    // One compacted symbol path keeps a stable E-row slot, like the stage-scope rules.
    if (descendants.length === 1 && compactRectangle(descendants[0].rectangle)) {
        scopeSlots[scopeMapKey(scopeKey)][bakeKey(scopeKey, layerIndex, frameIndex)] = slot;
    }
}

/**
 * Copies an instance for a row, taking a Graphic's firstFrame/loop from the span's start element.
 * The converted copy stores the displayed inner frame on later keyframes, so reading the frame
 * element at the range start would count that advance twice.
 * @param instance Instance on the run's first exported frame (its matrix is kept).
 * @param originElement Element at the run's origin frame, or null.
 * @returns The instance itself for a MovieClip or a missing origin, else a playback wrapper.
 */
function instanceWithOriginPlayback(instance, originElement) {
    if (!originElement || instanceBehavior(instance) !== SYMBOL_GRAPHIC) return instance;
    return { libraryItem: instance.libraryItem, symbolType: instance.symbolType, name: instance.name,
        firstFrame: originElement.firstFrame, loop: originElement.loop, matrix: instance.matrix,
        colorMode: instance.colorMode, colorAlphaPercent: instance.colorAlphaPercent };
}

/**
 * Reads a grouped layer's instance rows: one for a one-frame target, one per tween keyframe for
 * a multi-frame Graphic, whose playhead restarts there, and one for a MovieClip, which keeps
 * playing across its keyframes.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param elements Layer elements.
 * @param layer Layer that holds the instance.
 * @param from First exported scope frame.
 * @param scopeKey Scope wire key.
 * @param layerIndex Zero-based scope layer index.
 * @param slot Sibling slot the instance occupies.
 * @returns Sibling marker, or null when the layer must use the shape-group path.
 */
function groupInstanceSlot(state, elements, layer, from, scopeKey, layerIndex, slot) {
    var nestedDisabled = state.nestedDisabled;
    var name = String(layer.name || "Layer " + layerIndex);
    // The stage is the only scope with an empty key, like pushInstanceRow.
    var allowMovieClip = scopeKey === "";
    var runs = groupInstanceRuns(state, scopeKey, layerIndex, from);
    if (!runs) {
        if (elements.length !== 1 || !symbolElement(elements[0])) return null;
        if (nestedDisabled[bakeKey(scopeKey, layerIndex, fromFor(state, scopeKey))]) return null;
        if (!instanceRowEligible(state, elements[0], allowMovieClip)) return null;
        var movieClip = instanceBehavior(elements[0]) === SYMBOL_MOVIE_CLIP;
        var info = registerInstance(state, elements[0], scopeKey, layerIndex, 0, slot,
            from - instanceOrigin(state, layer, layerIndex, from, elements[0].libraryItem.name, movieClip), 0,
            toFor(state, scopeKey) - fromFor(state, scopeKey) + 1, name);
        return info ? { instance: info } : null;
    }
    // A committed multi-frame layer cannot fall back to a shape row: its later frames are
    // suppressed, so one flattened pose would animate with a frozen playhead. Cancel the group
    // and bake instead; the retry rolls back output, emittedInstances and usedOrder.
    if (nestedDisabled[bakeKey(scopeKey, layerIndex, fromFor(state, scopeKey))]) {
        throw { exportKind: "group-slot", layer: layerIndex, detail: "slot-geometry" };
    }
    var first = null;
    for (var runIndex = 0; runIndex < runs.length; runIndex++) {
        var run = runs[runIndex], runFrame = layer.frames[run.start];
        var runElement = runFrame && runFrame.elements && runFrame.elements.length === 1 &&
            symbolElement(runFrame.elements[0]) ? runFrame.elements[0] : null;
        if (!runElement || !instanceRowEligible(state, runElement, allowMovieClip)) {
            throw { exportKind: "group-slot", layer: layerIndex, detail: "slot-geometry" };
        }
        // One run carries one playback token, so every visible frame of it must play the admitted
        // target: a Graphic tail or span on the same item restarts at its keyframe and cannot
        // share the row. Ineligible frames cancel the group (never return to the shape path).
        for (var runFrameIndex = run.start; runFrameIndex < run.end; runFrameIndex++) {
            var frame = layer.frames[runFrameIndex];
            var frameElement = frame && frame.elements && frame.elements.length === 1 && frame.elements[0];
            if (!frameElement || !symbolElement(frameElement) ||
                instanceBehavior(frameElement) !==
                    run.symbolType) {
                throw { exportKind: "group-slot", layer: layerIndex, detail: "slot-geometry" };
            }
        }
        // ADR 0008 origin: a MovieClip run counts from its appearance start, even before the
        // exported range; a Graphic run counts from its authoring keyframe (which a span starting
        // before the range can place before the run's first exported frame).
        var elapsed = run.start - (run.origin !== undefined
            ? run.origin
            : instanceOrigin(state, layer, layerIndex, run.start, runElement.libraryItem.name,
                run.symbolType === SYMBOL_MOVIE_CLIP));
        var playbackElement = runElement;
        if (run.origin !== undefined) {
            var originFrame = layer.frames[run.origin];
            var originElement = originFrame && originFrame.elements && originFrame.elements.length === 1 &&
                originFrame.elements[0];
            playbackElement = instanceWithOriginPlayback(runElement, originElement);
        }
        var registered = registerInstance(state, playbackElement, scopeKey, layerIndex, 0, slot, elapsed,
            run.start - fromFor(state, scopeKey), run.end - fromFor(state, scopeKey), name);
        // instanceRowEligible repeats registerInstance's own gates; a future drift still bakes.
        if (!registered) throw { exportKind: "group-slot", layer: layerIndex, detail: "slot-geometry" };
        if (!first) first = registered;
    }
    // The caller only needs this layer's sibling slot, so the first run's record stands for all.
    return { instance: first };
}

/**
 * Lists the keyframe starts a layer holds before its tween spans are converted.
 * A tween span reports its own start frame for every frame it covers, so this is the authoring
 * keyframe boundary a multi-frame Graphic restarts its playhead at.
 * @param frames Layer frames.
 * @param from First exported frame.
 * @param to Last exported frame.
 * @returns Zero-based keyframe start frames, in order.
 */
function authoringKeyframeStarts(frames, from, to) {
    var starts = [];
    for (var frameIndex = from; frameIndex <= to; frameIndex++) {
        var frame = frames[frameIndex];
        if (frame && frame.elements && frame.elements.length && Number(frame.startFrame) === frameIndex) {
            starts.push(frameIndex);
        }
    }
    return starts;
}

/**
 * Lists the separate runs a grouped multi-frame instance target needs in the exported range.
 * A Graphic restarts its playhead at each tween keyframe, so the layer needs one row per
 * keyframe; a MovieClip keeps playing across its keyframes (probe, docs/animate-quirks.md), so
 * one run covers its continuous appearance, the whole grouped range. A one-frame target needs
 * the single row groupInstanceSlot writes.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param scopeKey Scope wire key.
 * @param layerIndex Zero-based scope layer index.
 * @param from First exported scope frame.
 * @returns Run boundaries in absolute frames (each with the admitted target's symbol type), or
 *     null when one row covers the range.
 */
function groupInstanceRuns(state, scopeKey, layerIndex, from) {
    var scopeGroups = state.scopeGroups, scopeKeyframes = state.scopeKeyframes;
    var spans = [], storedSpans = scopeGroups[scopeMapKey(scopeKey)] || [];
    for (var spanIndex = 0; spanIndex < storedSpans.length; spanIndex++) {
        if (storedSpans[spanIndex].layer === layerIndex) spans.push(storedSpans[spanIndex]);
    }
    if (!spans.length || spans[0].multiFrame !== true) return null;
    var to = toFor(state, scopeKey), symbolType = String(spans[0].symbolType || "");
    // commitGroupSpans' hold checks require the same instance on every exported frame outside the
    // spans, so a MovieClip's appearance has no gap inside [from, to] and one run can cover it. An
    // end-keyframe item swap stores a coverage end before the new item's frame, so the new item's
    // own row starts through the ordinary instance path.
    if (symbolType === SYMBOL_MOVIE_CLIP) {
        var coverageEnd = spans[0].coverageEnd === undefined ? to : spans[0].coverageEnd;
        // A range that ends before the swap frame clips the old item's row to the exported range.
        return [{ start: from, end: Math.min(coverageEnd, to) + 1, symbolType: symbolType }];
    }
    var starts = (scopeKeyframes[scopeMapKey(scopeKey)] || {})[layerIndex] || [];
    var bounds = [from];
    for (var startIndex = 0; startIndex < starts.length; startIndex++) {
        if (starts[startIndex] > from && starts[startIndex] <= to) bounds.push(starts[startIndex]);
    }
    bounds.push(to + 1);
    var runs = [];
    for (var boundIndex = 0; boundIndex + 1 < bounds.length; boundIndex++) {
        var runRecord = { start: bounds[boundIndex], end: bounds[boundIndex + 1], symbolType: symbolType };
        // Only a span that starts before the range needs an origin override: its run begins at the
        // range start, while the Graphic counts from the span's own (earlier) keyframe. Other runs
        // keep the existing origin walk, which finds a hold keyframe before the run.
        if (boundIndex === 0 && spans[0].start < from) runRecord.origin = spans[0].start;
        runs.push(runRecord);
    }
    return runs;
}

/**
 * Tells whether a non-rotating span animates its target's instance row.
 * A nested Graphic shares one precomp with a G span; the compact E path stays only for the
 * single E-compactable placement, whose flattened path is smaller than an instance row.
 * A MovieClip takes the same row on the stage only, where a MovieClip row exists; its Classic
 * tween only moves it, so the row's playback is the untweened one (docs/animate-quirks.md).
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param frames Converted layer frames.
 * @param end Terminal keyframe.
 * @param startEl Span start element.
 * @param allowMovieClip Whether the scope may write a MovieClip row.
 * @param beforeRange Whether the span starts before the exported range.
 * @returns True when the span animates an instance row.
 */
function instanceSpanTarget(state, frames, end, startEl, allowMovieClip, beforeRange) {
    if (!startEl || !symbolElement(startEl) || !instanceRowEligible(state, startEl, allowMovieClip)) return false;
    // A Classic tween does not change a Graphic's playback, and each tween keyframe restarts it at
    // that keyframe's own firstFrame (probe, docs/animate-quirks.md), so a multi-frame target takes
    // the row too: groupInstanceRuns writes one run per keyframe, which the wire grammar allows.
    // A MovieClip keeps playing across those keyframes, so it takes one run for the appearance.
    var endEl = frames[end].elements.length === 1 && frames[end].elements[0];
    if (!endEl || !endEl.libraryItem || endEl.libraryItem.name !== startEl.libraryItem.name) return false;
    // A span starting before the range takes the row/G path even for a compact-path target: the
    // compact E rows need both endpoints inside the exported range.
    return beforeRange || !keepsCompactPath(state, startEl);
}

/**
 * Tells whether the compact E path is the smaller output for a non-rotating instance span.
 * It is smaller only for exactly one placement of a one-frame symbol holding one unstroked
 * path, which the E row flattens into two keys. A shared or nested symbol shares one precomp
 * instead of costing its flattened path per frame.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param element Span endpoint instance.
 * @returns True when the span keeps the compact E path.
 */
function keepsCompactPath(state, element) {
    var item = element.libraryItem;
    if (!item || !item.timeline || item.timeline.frameCount !== 1) return false;
    // Content first: it is one frame, while the placement count walks every exported timeline.
    return compactSymbolContent(state, item) && instancePlacementCount(state, item.name) === 1;
}

/**
 * Counts the instances that place one Library item in the exported scopes.
 * shortcut: reads the stage and the planned symbol definitions, so a placement inside an item
 * that is not exported is not counted; that undercount keeps the compact path and never drops
 * content, so it needs no diagnostic. Only frames the export writes count, and a layer counts
 * its widest frame, so a held or tweened placement counts once.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param itemName Library item name.
 * @returns Number of placements.
 */
function instancePlacementCount(state, itemName) {
    var firstFrame = state.firstFrame, instancePlacements = state.instancePlacements,
        lastFrame = state.lastFrame, plannedOrder = state.plannedOrder, timeline = state.timeline;
    var key = "$" + itemName;
    if (instancePlacements[key] !== undefined) return instancePlacements[key];
    var timelines = [timeline], fromFrames = [firstFrame], toFrames = [lastFrame], total = 0;
    for (var plannedIndex = 0; plannedIndex < plannedOrder.length; plannedIndex++) {
        var plannedEntry = plannedOrder[plannedIndex];
        var plannedItem = libraryItemByName(state, plannedEntry.name) || plannedEntry.item;
        if (plannedItem && plannedItem.timeline) {
            timelines.push(plannedItem.timeline);
            fromFrames.push(0);
            toFrames.push(plannedEntry.frames - 1);
        }
    }
    try {
        for (var timelineIndex = 0; timelineIndex < timelines.length; timelineIndex++) {
            total += widestInstanceCount(timelines[timelineIndex], itemName,
                fromFrames[timelineIndex], toFrames[timelineIndex]);
        }
    } catch (error) {
        // An unreadable timeline only undercounts, which keeps the compact E path: the same
        // content on more placements, never less. The extraction pass reports its own failures.
        total = widestInstanceCount(timeline, itemName, firstFrame, lastFrame);
    }
    instancePlacements[key] = total;
    return total;
}

/**
 * Counts the most instances of one item any single layer holds inside the exported frames.
 * Mask and masked layers are skipped, as extraction skips them.
 * @param scopeTimeline Timeline to read.
 * @param itemName Library item name.
 * @param from First exported frame of the timeline.
 * @param to Last exported frame of the timeline.
 * @returns Placement count for the timeline.
 */
function widestInstanceCount(scopeTimeline, itemName, from, to) {
    var layers = scopeTimeline.layers || [], total = 0;
    for (var layerIndex = 0; layerIndex < layers.length; layerIndex++) {
        var layer = layers[layerIndex];
        if (layer.layerType === "mask" || layer.layerType === "masked") continue;
        var frames = layer.frames || [], last = Math.min(to, frames.length - 1), widest = 0;
        for (var frameIndex = from; frameIndex <= last; frameIndex++) {
            var elements = frames[frameIndex] && frames[frameIndex].elements ? frames[frameIndex].elements : [];
            var matching = 0;
            for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                if (elements[elementIndex] && elements[elementIndex].libraryItem &&
                    elements[elementIndex].libraryItem.name === itemName) matching++;
            }
            if (matching > widest) widest = matching;
        }
        total += widest;
    }
    return total;
}

/**
 * Tells whether one extracted rectangle is a single unstroked closed path.
 * Shared by the compact E slot, the group slot and the compact-content pre-check, so the
 * pre-check cannot choose E where extraction would not produce an E slot.
 * @param rectangle Extracted rectangle, or a falsy value.
 * @returns True for the one plain path a compact row carries.
 */
function compactRectangle(rectangle) {
    return !!rectangle && !rectangle.kind && !rectangle.skip && !rectangle.paths && !rectangle.stroke &&
        !rectangle.gradient;
}

/**
 * Tells whether an item's content is the one unstroked path the compact E row can flatten.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Animate Library item with a one-frame timeline.
 * @returns True for a single unstroked path and nothing else.
 */
function compactSymbolContent(state, item) {
    var compactContent = state.compactContent;
    var key = "$" + item.name;
    if (compactContent[key] !== undefined) return compactContent[key];
    var result = true, shapeCount = 0;
    try {
        var layers = item.timeline.layers || [];
        for (var layerIndex = 0; result && layerIndex < layers.length; layerIndex++) {
            var frame = layers[layerIndex].frames && layers[layerIndex].frames[0];
            var elements = frame && frame.elements ? frame.elements : [];
            for (var elementIndex = 0; result && elementIndex < elements.length; elementIndex++) {
                var element = elements[elementIndex];
                if (!isRawShape(element)) {
                    result = false;
                } else if (compactRectangle(readRectangle(element.contours ? element : element.shape))) {
                    shapeCount++;
                } else {
                    result = false;
                }
            }
        }
        result = result && shapeCount === 1;
    } catch (error) {
        // Unreadable content only means "not the compact case", which keeps the instance row;
        // extraction re-reads the same content and reports its own diagnostic.
        result = false;
    }
    compactContent[key] = result;
    return result;
}
