// @requires lottie/contours, lottie/symbol
/**
 * Compares two contour point lists exactly, including every curve control.
 * @param left First point list.
 * @param right Second point list.
 * @returns True when both lists have the same shape and coordinates.
 */
function sameMaskPoints(left, right) {
    if (!left || !right || left.length !== right.length) return false;
    for (var pointIndex = 0; pointIndex < left.length; pointIndex++) {
        var leftPoint = left[pointIndex], rightPoint = right[pointIndex];
        if (!leftPoint || !rightPoint || leftPoint.length !== rightPoint.length) return false;
        for (var coordinate = 0; coordinate < leftPoint.length; coordinate++) {
            if (leftPoint[coordinate] !== rightPoint[coordinate]) return false;
        }
    }
    return true;
}

/**
 * Reads one element matrix as comparable values, treating a missing matrix as identity.
 * @param element Raw shape element.
 * @returns Six values in a,b,c,d,tx,ty order.
 */
function maskMatrixValues(element) {
    var matrix = element.matrix;
    if (!matrix) return [1, 0, 0, 1, 0, 0];
    return [matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty];
}

/**
 * Compares two matrix value lists exactly.
 * @param left First matrix values.
 * @param right Second matrix values.
 * @returns True when every value matches.
 */
function sameMaskMatrix(left, right) {
    for (var valueIndex = 0; valueIndex < left.length; valueIndex++) {
        if (left[valueIndex] !== right[valueIndex]) return false;
    }
    return true;
}

/**
 * Tells whether one keyframe is the terminal keyframe of a span of the given kind that ends just
 * before it. A range that starts inside the held terminal after a span does not overlap the span, so
 * the copy records no span for it; the authored frames still show the span that ended here.
 * @param frames Layer frames.
 * @param keyframeIndex Keyframe the frame holds (its startFrame), or NaN.
 * @param tweenType Tween type of the span that must end there (`shape` or `motion`).
 * @returns True when the frame before that keyframe is that kind of span ending there.
 */
function maskSpanEndsAt(frames, keyframeIndex, tweenType) {
    if (!(keyframeIndex > 0)) return false;
    var previous = frames[keyframeIndex - 1];
    if (!previous || previous.tweenType !== tweenType) return false;
    var start = Number(previous.startFrame);
    var duration = Number(previous.duration);
    return isFinite(start) && isFinite(duration) && duration >= 1 && start + duration === keyframeIndex;
}

/**
 * Tells whether a static instance frame may be mask-pair content. It must belong to a Classic span
 * the copy converted, or hold the terminal pose of an authored Classic tween that lies before the
 * exported range (which records no span). The plan's pose check then rejects a plain keyframe that
 * jumps the pose, so this only decides whether the layer is a moving-content candidate at all.
 * @param classicSpans Converted Classic spans of the layer, or null.
 * @param frames Layer frames.
 * @param keyframe Frame's keyframe start (its startFrame).
 * @returns True when the layer's Classic span covers the frame or ended just before it.
 */
function maskContentHold(classicSpans, frames, keyframe) {
    return !!classicSpans || maskSpanEndsAt(frames, keyframe, "motion");
}

/**
 * Finds the converted Shape span that covers one zero-based frame.
 * @param spans Converted spans of the mask layer, or null.
 * @param frameIndex Zero-based frame.
 * @returns The span record, or null when the frame is outside every span.
 */
function maskSpanAt(spans, frameIndex) {
    if (!spans) return null;
    for (var spanIndex = 0; spanIndex < spans.length; spanIndex++) {
        if (frameIndex >= spans[spanIndex].start && frameIndex <= spans[spanIndex].end) return spans[spanIndex];
    }
    return null;
}

/**
 * Reads the single element a mask pair holds on one frame.
 * A supported static frame holds one raw shape or one readable single-frame Graphic instance; a
 * Shape span's converted frame holds its contour, and a Classic span's converted frame holds the
 * instance with its interpolated matrix. Any other tween frame or a second element leaves the pair
 * outside the supported subset.
 * @param frame Frame record.
 * @param frameIndex Zero-based frame being read.
 * @param spans Converted Shape spans of the layer, or null.
 * @param classicSpans Converted Classic spans of the layer, or null.
 * @param instanceNeedsSpan Whether a static instance frame is content only as a Classic hold: the
 *     masked layer's moving content is out of the static instance slice.
 * @param layerFrames Frames of the layer, read only when `instanceNeedsSpan` is set.
 * @returns `{ element, instance }`, or null when the frame is outside the subset.
 */
function maskContentElement(frame, frameIndex, spans, classicSpans, instanceNeedsSpan, layerFrames) {
    if (!frame) return null;
    var elements = frame.elements;
    if (!elements || elements.length !== 1) return null;
    var element = elements[0], tweenType = frame.tweenType;
    if (!tweenType || tweenType === "none") {
        if (isRawShape(element)) return { element: element, instance: false };
        var staticInstance = maskGraphicInstance(element);
        if (staticInstance && (!instanceNeedsSpan ||
            maskContentHold(classicSpans, layerFrames, Number(frame.startFrame)))) {
            return { element: staticInstance, instance: true };
        }
        return null;
    }
    // Shape tween, not Motion/Classic: a Shape span is read from the disposable copy, where
    // conversion makes every span frame its own keyframe with Animate's true intermediate contour
    // (probe verification-runs/mask-shape-tween-probe-20261129T073420Z). Only a span the copy really
    // converted is recorded, so a failed or skipped conversion leaves the pair out.
    if (Number(frame.startFrame) !== frameIndex) return null;
    if (tweenType === "shape") {
        if (!maskSpanAt(spans, frameIndex) || !isRawShape(element)) return null;
        return { element: element, instance: false };
    }
    // A converted Classic keyframe still reports "motion" with its own matrix (probe
    // verification-runs/mask-instance-probe-20261129T090101Z-props); the span record proves the copy
    // converted it rather than the authored frames still holding the start pose.
    if (tweenType === "motion" && maskSpanAt(classicSpans, frameIndex)) {
        var spanInstance = maskGraphicInstance(element);
        return spanInstance ? { element: spanInstance, instance: true } : null;
    }
    return null;
}

// Real-Animate run verification-runs/lottie-render-2026-11-29T02-20-30-826Z-11418 covered a stage
// mask layer's raw-shape readback, the exported masksProperties and the published render.
/**
 * Reads one supported closed contour from a raw shape element.
 * @param element Raw shape element.
 * @param isMask Whether the contour must be a solid, unstroked fill (the mask layer), not just any supported shape.
 * @param allowPolygon Whether a straight contour may have any vertex count from 3 up (a Shape-tween
 *     mask's intermediate contour); the masked layer keeps the rectangle rule.
 * @returns Contour record, or null when the shape is outside the supported subset.
 */
function maskRectangle(element, isMask, allowPolygon) {
    var rectangle = readRectangle(element.contours ? element : element.shape, allowPolygon);
    if (!rectangle || rectangle.kind || rectangle.skip || rectangle.paths || !rectangle.closed || !rectangle.points) {
        return null;
    }
    // Animate masks use the fill area; a stroke, gradient or empty fill is out of the mask slice.
    // A supported contour beside an ignored interior fill would ride on a mask whose coverage
    // Animate also fills from that contour, and the mask layer has no S row to carry its diagnostic.
    if (isMask && (rectangle.stroke || !rectangle.fill || rectangle.diagnostic)) return null;
    // A gradient's per-frame consistency can drop the slot in convert, which would orphan the mask.
    if (rectangle.gradient) return null;
    return rectangle;
}

/**
 * Reads one element matrix as an object, treating a missing matrix as identity.
 * @param element Animate element.
 * @returns Matrix object, or null when a component is unreadable.
 */
function maskElementMatrix(element) {
    var matrix = element.matrix;
    if (!matrix) return { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    var names = ["a", "b", "c", "d", "tx", "ty"], parsed = {}, nameIndex, value;
    for (nameIndex = 0; nameIndex < names.length; nameIndex++) {
        value = Number(matrix[names[nameIndex]]);
        if (!isFinite(value)) return null;
        parsed[names[nameIndex]] = value;
    }
    return parsed;
}

/**
 * Reads the local contour of a mask-pair instance's symbol definition.
 * Requires one normal layer holding one raw shape; a nested instance, an inner mask or guide, a
 * stroke, a hole or several contours are outside the mask slice. The definition is cached per item
 * name because every exported frame reads the same shape.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Graphic instance on the mask or masked layer.
 * @returns `{ orientation, points, matrix, closed, fill }` in symbol-local coordinates, or null when
 *     unsupported.
 */
function maskInstanceShape(state, instance) {
    var maskSymbolShapes = state.maskSymbolShapes, item = instance.libraryItem, key = "$" + item.name;
    if (maskSymbolShapes[key] !== undefined) return maskSymbolShapes[key];
    var shape = null;
    if (maskGraphicInstance(instance)) {
        var layers = item.timeline.layers || [];
        var layer = layers.length === 1 ? layers[0] : null;
        var frame = layer && layer.frames ? layer.frames[0] : null;
        var elements = frame && frame.elements;
        if (layer && layer.layerType === "normal" && elements && elements.length === 1 && isRawShape(elements[0])) {
            var rectangle = maskRectangle(elements[0], true, false);
            var matrix = maskElementMatrix(elements[0]);
            if (rectangle && matrix) {
                shape = { orientation: String(rectangle.orientation), points: rectangle.points, matrix: matrix,
                    closed: rectangle.closed, fill: rectangle.fill };
            }
        }
    }
    maskSymbolShapes[key] = shape;
    return shape;
}

/**
 * Places one instance's symbol contour in its parent coordinates.
 * The instance matrix places the symbol and the inner element matrix places its raw shape, matching
 * the composed contour the mask probe measured (verification-runs/mask-instance-probe-20261129T090101Z-props).
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Graphic instance on the exported frame.
 * @returns Rectangle record with transformed points, closed/fill kept for a shape row, or null.
 */
function maskInstanceRectangle(state, instance) {
    var shape = maskInstanceShape(state, instance);
    var instanceMatrix = maskElementMatrix(instance);
    if (!shape || !instanceMatrix) return null;
    var matrix = composeInstanceMatrix(instanceMatrix, shape.matrix);
    if (!matrix) return null;
    // The definition's points are cached for every frame, so transform a copy (lottie/contours holds
    // the shared contour transform used by extraction too).
    var points = [], pointIndex;
    for (pointIndex = 0; pointIndex < shape.points.length; pointIndex++) {
        points.push(shape.points[pointIndex].slice(0));
    }
    var rectangle = { points: points, orientation: shape.orientation, closed: shape.closed, fill: shape.fill };
    if (!transformContourMatrix(rectangle, matrix)) return null;
    return rectangle;
}

/**
 * Builds one supported mask contour plan for a mask layer.
 * A layer folder above the mask only groups it; any other parent makes the mask a mask-on-mask (or
 * nested) layer that stays outside the slice, so its masked layers are omitted instead of being
 * exported against another mask.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param layers Timeline layers.
 * @param layerIndex Mask layer index.
 * @param from First exported frame.
 * @param to Last exported frame.
 * @returns Plan with one contour per exported frame, or null when the mask is unsupported.
 */
function maskContoursFor(state, layers, layerIndex, from, to) {
    var layer = layers[layerIndex], parent = null;
    try {
        parent = layer.parentLayer || null;
    } catch (parentError) {
        // An unreadable relationship cannot prove this mask is the top of its stack.
        return null;
    }
    // A folder parent groups the layer without masking it; every other parent is a mask-on-mask.
    if (parent && parent.layerType !== "folder") return null;
    // A converted span is read one keyframe at a time, so its frames may change contour per frame;
    // every other frame keeps the static same-contour rule. A Shape span may also carry any straight
    // vertex count, while a Classic span moves one Graphic instance's contour.
    var spans = state.maskShapeSpans["$" + layerIndex] || null;
    var classicSpans = state.maskClassicSpans["$" + layerIndex] || null;
    var contours = {}, first = null, firstInstanceName = null, instanceMask = null;
    for (var frameIndex = from; frameIndex <= to; frameIndex++) {
        var maskFrame = layer.frames[frameIndex];
        var maskEntry = maskContentElement(maskFrame, frameIndex, spans, classicSpans, false, null);
        if (!maskEntry) return null;
        // The mask keeps one kind and one symbol definition over the whole range.
        if (instanceMask === null) instanceMask = maskEntry.instance;
        else if (instanceMask !== maskEntry.instance) return null;
        var instanceName = maskEntry.instance && maskEntry.element.libraryItem
            ? String(maskEntry.element.libraryItem.name) : "";
        if (firstInstanceName === null) firstInstanceName = instanceName;
        else if (firstInstanceName !== instanceName) return null;
        // The converted terminal keyframe reads tweenType "none", and a frame after the span holds
        // it; both name a frame inside a recorded span as their keyframe start. A range that starts
        // after the span reads it from the authored frames instead, since no copy recorded a span.
        var keyframeIndex = Number(maskFrame.startFrame);
        var span = maskSpanAt(spans, keyframeIndex) || maskSpanAt(classicSpans, keyframeIndex);
        if (!span && maskSpanEndsAt(layer.frames, keyframeIndex, "shape")) span = true;
        var rectangle = maskEntry.instance ? maskInstanceRectangle(state, maskEntry.element)
            : maskRectangle(maskEntry.element, true, !!span);
        if (!rectangle) return null;
        if (!first) first = rectangle;
        else if (!span && !sameMaskPoints(first.points, rectangle.points)) {
            // A moved or keyframed mask outside a span stays omitted; only a span is animated.
            return null;
        }
        contours[frameIndex] = { orientation: String(rectangle.orientation), points: rectangle.points };
    }
    return { maskLayer: layerIndex, contours: contours };
}

/**
 * Builds one masked layer's content plan under a supported mask plan.
 * The masked layer must report that mask layer as its parent. Its content stays one static raw shape
 * or one single-frame Graphic instance: a converted Classic span's frames carry their own contour as
 * the layer's shape rows, and every other instance frame is a hold that repeats the previous pose.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param layers Timeline layers.
 * @param maskLayerIndex Mask layer index.
 * @param maskedLayerIndex Masked layer index directly below that mask layer.
 * @param contours Mask contours of the shared mask plan (reused, not copied).
 * @param from First exported frame.
 * @param to Last exported frame.
 * @returns Pair plan with the shared contours and, for a moving Graphic instance, one rectangle per
 *     exported frame, or null when the masked layer is unsupported.
 */
function maskContentPlanFor(state, layers, maskLayerIndex, maskedLayerIndex, contours, from, to) {
    var maskedLayer = layers[maskedLayerIndex];
    // Real Animate reports the mask layer as every masked layer's parent (stage probe run
    // 2026-11-29T01-59-45-709Z-99868). A masked layer parented elsewhere is not this mask's target.
    var maskedParent = null;
    try {
        maskedParent = maskedLayer.parentLayer || null;
    } catch (parentError) {
        // An unreadable relationship cannot be confirmed; keep this pair omitted.
        return null;
    }
    if (!maskedParent || maskedParent !== layers[maskLayerIndex]) return null;
    var maskedSpans = state.maskClassicSpans["$" + maskedLayerIndex] || null;
    var contents = null, firstMasked = false, firstMaskedPoints = null, firstMaskedMatrix = null;
    var contentInstance = undefined, contentName = null, contentPose = null, contentTweened = false;
    for (var frameIndex = from; frameIndex <= to; frameIndex++) {
        var maskedFrame = maskedLayer.frames[frameIndex];
        var maskedEntry = maskContentElement(maskedFrame, frameIndex, null, maskedSpans, true, maskedLayer.frames);
        if (!maskedEntry) return null;
        // The content keeps one kind and, for an instance, one symbol over the range.
        if (contentInstance === undefined) contentInstance = maskedEntry.instance;
        else if (contentInstance !== maskedEntry.instance) return null;
        var maskedRectangle = null, maskedMatrix = null;
        if (maskedEntry.instance) {
            var maskedInstanceName = maskedEntry.element.libraryItem
                ? String(maskedEntry.element.libraryItem.name) : "";
            if (contentName === null) contentName = maskedInstanceName;
            else if (contentName !== maskedInstanceName) return null;
            // The converted span owns its frames' poses. Every other instance frame is a static hold:
            // it must repeat the previous pose, except the terminal keyframe a converted span ends on.
            var contentRectangle = maskInstanceRectangle(state, maskedEntry.element);
            if (!contentRectangle || instanceAlpha(maskedEntry.element) !== 100) return null;
            var frameTweened = !!maskSpanAt(maskedSpans, frameIndex) && maskedFrame.tweenType === "motion";
            if (!frameTweened) {
                var contentMatrix = maskMatrixValues(maskedEntry.element);
                var terminalAfterTween = contentTweened &&
                    !!maskSpanAt(maskedSpans, Number(maskedFrame.startFrame));
                if (contentPose !== null && !terminalAfterTween && !sameMaskMatrix(contentPose, contentMatrix)) {
                    // A pose jump on a plain keyframe is frame-by-frame content, not a moving tween.
                    return null;
                }
                contentPose = contentMatrix;
            }
            contentTweened = frameTweened;
            contents = contents || {};
            contents[frameIndex] = contentRectangle;
        } else {
            maskedRectangle = maskRectangle(maskedEntry.element, false);
            maskedMatrix = maskMatrixValues(maskedEntry.element);
            if (!maskedRectangle) return null;
            // The K row carries only the mask contour, while extraction shifts the masked content
            // by its matrix. A masked shape that changes on an ordinary keyframe or moves would
            // leave one contour over content Animate showed elsewhere, so omit this pair.
            if (firstMasked &&
                (!sameMaskPoints(firstMaskedPoints, maskedRectangle.points) ||
                    !sameMaskMatrix(firstMaskedMatrix, maskedMatrix))) {
                return null;
            }
            if (!firstMasked) {
                firstMasked = true;
                firstMaskedPoints = maskedRectangle.points;
                firstMaskedMatrix = maskedMatrix;
            }
        }
    }
    return { maskLayer: maskLayerIndex, maskedLayer: maskedLayerIndex, contours: contours, contents: contents };
}

/**
 * Reads the supported mask pairs of one scope.
 * Symbol timelines keep their existing omission. Each mask layer may cover every masked layer
 * directly beneath it, and a scope may hold several independent mask stacks; every pair is planned
 * on its own, so an unsupported pair keeps its `mask` diagnostic without dropping the others.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param timeline Scope timeline.
 * @param from First exported frame.
 * @param to Last exported frame.
 * @param isStage Whether the scope is the stage.
 * @returns Plans indexed by mask layer index (one per supported mask layer) and by masked layer
 *     index (one pair plan per supported pair).
 */
function readMaskPlans(state, timeline, from, to, isStage) {
    var plans = [], layers = timeline.layers || [];
    if (!isStage) return plans;
    for (var layerIndex = 0; layerIndex < layers.length; layerIndex++) {
        if (layers[layerIndex].layerType !== "mask") continue;
        var maskPlan = maskContoursFor(state, layers, layerIndex, from, to);
        if (!maskPlan) continue;
        var maskedLayers = [];
        for (var maskedIndex = layerIndex + 1;
            maskedIndex < layers.length && layers[maskedIndex].layerType === "masked";
            maskedIndex++) {
            var plan = maskContentPlanFor(state, layers, layerIndex, maskedIndex, maskPlan.contours, from, to);
            if (!plan) continue;
            plans[maskedIndex] = plan;
            maskedLayers.push(maskedIndex);
        }
        if (maskedLayers.length) {
            // Read by dropMaskPair only, to keep the mask plan while another pair remains.
            maskPlan.maskedLayers = maskedLayers;
            plans[layerIndex] = maskPlan;
        }
    }
    return plans;
}

/**
 * Drops one pair from the mask plans after its sibling slot moved, keeping every other pair.
 * The mask layer itself stays supported while another masked layer is planned under it.
 * @param plans Mask plans returned by readMaskPlans.
 * @param maskedLayerIndex Masked layer whose pair is dropped.
 */
function dropMaskPair(plans, maskedLayerIndex) {
    var plan = plans[maskedLayerIndex];
    if (!plan) return;
    delete plans[maskedLayerIndex];
    var maskPlan = plans[plan.maskLayer];
    if (!maskPlan || !maskPlan.maskedLayers) return;
    var remaining = [];
    for (var pairIndex = 0; pairIndex < maskPlan.maskedLayers.length; pairIndex++) {
        if (maskPlan.maskedLayers[pairIndex] !== maskedLayerIndex) {
            remaining.push(maskPlan.maskedLayers[pairIndex]);
        }
    }
    maskPlan.maskedLayers = remaining;
    if (!remaining.length) delete plans[plan.maskLayer];
}

/**
 * Formats one contour point list for a K row, using the S row's point grammar.
 * @param points Contour points with optional quadratic controls.
 * @returns Semicolon-separated points.
 */
function maskPointsText(points) {
    var parts = [];
    for (var pointIndex = 0; pointIndex < points.length; pointIndex++) {
        parts.push(points[pointIndex].join(","));
    }
    return parts.join(";");
}
