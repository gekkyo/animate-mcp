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
 * Tells whether one keyframe is the terminal keyframe of a Shape span that ends just before it.
 * A range that starts inside the held terminal after a span does not overlap the span, so the copy
 * records no span for it; the authored frames still show the span that ended here.
 * @param frames Mask layer frames.
 * @param keyframeIndex Keyframe the frame holds (its startFrame), or NaN.
 * @returns True when the frame before that keyframe is a Shape span ending there.
 */
function maskSpanEndsAt(frames, keyframeIndex) {
    if (!(keyframeIndex > 0)) return false;
    var previous = frames[keyframeIndex - 1];
    if (!previous || previous.tweenType !== "shape") return false;
    var start = Number(previous.startFrame);
    var duration = Number(previous.duration);
    return isFinite(start) && isFinite(duration) && duration >= 1 && start + duration === keyframeIndex;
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
 * Reads the single raw shape a mask pair holds on one frame.
 * A tween frame or a second element leaves the pair outside the supported subset, except a
 * Shape-tween span frame that the disposable copy converted into its own keyframe.
 * @param frame Frame record.
 * @param frameIndex Zero-based frame being read.
 * @param spans Converted Shape spans of the mask layer, or null for the masked layer.
 * @returns The element, or null when the frame is not one supported raw shape.
 */
function maskShapeElement(frame, frameIndex, spans) {
    if (!frame) return null;
    var tweenType = frame.tweenType;
    if (tweenType && tweenType !== "none") {
        // Shape tween, not Motion/Classic: a Shape span is read from the disposable copy, where
        // conversion makes every span frame its own keyframe with Animate's true intermediate
        // contour (probe verification-runs/mask-shape-tween-probe-20261129T073420Z). Only a span the
        // copy really converted is recorded, so a failed or skipped conversion leaves the pair out.
        if (tweenType !== "shape" || !maskSpanAt(spans, frameIndex) || Number(frame.startFrame) !== frameIndex) {
            return null;
        }
    }
    var elements = frame.elements;
    if (!elements || elements.length !== 1 || !isRawShape(elements[0])) return null;
    return elements[0];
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
 * Builds one supported mask plan for a mask layer and the single masked layer below it.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param layers Timeline layers.
 * @param layerIndex Mask layer index.
 * @param from First exported frame.
 * @param to Last exported frame.
 * @returns Plan with one contour per exported frame and the masked layer index, or null when unsupported.
 */
function maskPlanFor(state, layers, layerIndex, from, to) {
    var maskedLayerIndex = layerIndex + 1, maskedLayer = layers[maskedLayerIndex];
    if (!maskedLayer || maskedLayer.layerType !== "masked") return null;
    // Several masked layers share one mask in Animate, but one K row names one sibling slot; keep
    // the one-masked-layer slice until the row carries a group id.
    var afterMasked = layers[maskedLayerIndex + 1];
    if (afterMasked && afterMasked.layerType === "masked") return null;
    // Real Animate reports the mask layer as the masked layer's parent (stage probe run
    // 2026-11-29T01-59-45-709Z-99868). A masked layer parented elsewhere is not this mask's target.
    var maskedParent = null;
    try {
        maskedParent = maskedLayer.parentLayer || null;
    } catch (parentError) {
        // An unreadable relationship cannot be confirmed; keep the pair omitted.
        return null;
    }
    // The mask relationship must be readable and point at this mask layer: an unconfirmed parent
    // could otherwise associate another masked layer's content with this contour.
    if (!maskedParent || maskedParent !== layers[layerIndex]) return null;
    // A converted Shape span is read one keyframe at a time, so its frames may change contour per
    // frame and carry any straight vertex count; every other frame keeps the static same-contour rule.
    var spans = state.maskShapeSpans["$" + layerIndex] || null;
    var contours = {}, first = null, firstMaskedPoints = null, firstMaskedMatrix = null;
    for (var frameIndex = from; frameIndex <= to; frameIndex++) {
        var maskFrame = layers[layerIndex].frames[frameIndex];
        var maskElement = maskShapeElement(maskFrame, frameIndex, spans);
        var maskedElement = maskShapeElement(maskedLayer.frames[frameIndex], frameIndex, null);
        if (!maskElement || !maskedElement) return null;
        // The converted terminal keyframe reads tweenType "none", and a frame after the span holds
        // it; both name a frame inside a recorded span as their keyframe start. A range that starts
        // after the span reads it from the authored frames instead, since no copy recorded a span.
        var keyframeIndex = Number(maskFrame.startFrame);
        var span = maskSpanAt(spans, keyframeIndex);
        if (!span && maskSpanEndsAt(layers[layerIndex].frames, keyframeIndex)) span = true;
        var rectangle = maskRectangle(maskElement, true, !!span);
        var maskedRectangle = maskRectangle(maskedElement, false);
        if (!rectangle || !maskedRectangle) return null;
        var maskedMatrix = maskMatrixValues(maskedElement);
        if (!first) {
            first = rectangle;
            firstMaskedPoints = maskedRectangle.points;
            firstMaskedMatrix = maskedMatrix;
        } else {
            // The K row carries only the mask contour, while extraction shifts the masked content
            // by its matrix. A masked shape that changes on an ordinary keyframe or moves would
            // leave one contour over content Animate showed elsewhere, so omit the pair.
            if (!sameMaskPoints(firstMaskedPoints, maskedRectangle.points) ||
                !sameMaskMatrix(firstMaskedMatrix, maskedMatrix)) {
                return null;
            }
            if (!span && !sameMaskPoints(first.points, rectangle.points)) {
                // A moved or keyframed mask outside a Shape span stays omitted; only the span is animated.
                return null;
            }
        }
        contours[frameIndex] = { orientation: String(rectangle.orientation), points: rectangle.points };
    }
    return { maskLayer: layerIndex, maskedLayer: maskedLayerIndex, contours: contours };
}

/**
 * Reads the supported mask plans of one scope.
 * Symbol timelines keep their existing omission, and a scope with several mask layers keeps it too:
 * one K row names a sibling slot without a mask identity, so two contours could otherwise collide.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param timeline Scope timeline.
 * @param from First exported frame.
 * @param to Last exported frame.
 * @param isStage Whether the scope is the stage.
 * @returns Plans indexed by mask layer index and masked layer index (both point at the same plan).
 */
function readMaskPlans(state, timeline, from, to, isStage) {
    var plans = [], maskCount = 0, layers = timeline.layers || [];
    if (!isStage) return plans;
    for (var countIndex = 0; countIndex < layers.length; countIndex++) {
        if (layers[countIndex].layerType === "mask") maskCount++;
    }
    if (maskCount !== 1) return plans;
    for (var layerIndex = 0; layerIndex < layers.length; layerIndex++) {
        if (layers[layerIndex].layerType !== "mask") continue;
        var plan = maskPlanFor(state, layers, layerIndex, from, to);
        if (plan) {
            plans[layerIndex] = plan;
            plans[plan.maskedLayer] = plan;
        }
    }
    return plans;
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
