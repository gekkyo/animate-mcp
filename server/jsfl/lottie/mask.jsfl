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
 * Reads the single raw shape a mask pair holds on one frame.
 * A tween frame or a second element leaves the pair outside the supported static subset.
 * @param frame Frame record.
 * @returns The element, or null when the frame is not one static raw shape.
 */
function maskShapeElement(frame) {
    if (!frame || (frame.tweenType && frame.tweenType !== "none")) return null;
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
 * @returns Contour record, or null when the shape is outside the supported subset.
 */
function maskRectangle(element, isMask) {
    var rectangle = readRectangle(element.contours ? element : element.shape);
    if (!rectangle || rectangle.kind || rectangle.skip || rectangle.paths || !rectangle.closed || !rectangle.points) {
        return null;
    }
    // Animate masks use the fill area; a stroke, gradient or empty fill is out of the static slice.
    // A supported contour beside an ignored interior fill would ride on a mask whose coverage
    // Animate also fills from that contour, and the mask layer has no S row to carry its diagnostic.
    if (isMask && (rectangle.stroke || !rectangle.fill || rectangle.diagnostic)) return null;
    // A gradient's per-frame consistency can drop the slot in convert, which would orphan the mask.
    if (rectangle.gradient) return null;
    return rectangle;
}

/**
 * Builds one supported mask plan for a mask layer and the single masked layer below it.
 * @param layers Timeline layers.
 * @param layerIndex Mask layer index.
 * @param from First exported frame.
 * @param to Last exported frame.
 * @returns Plan with the mask contour and the masked layer index, or null when unsupported.
 */
function maskPlanFor(layers, layerIndex, from, to) {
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
    var contour = null, orientation = "";
    for (var frameIndex = from; frameIndex <= to; frameIndex++) {
        var maskElement = maskShapeElement(layers[layerIndex].frames[frameIndex]);
        var maskedElement = maskShapeElement(maskedLayer.frames[frameIndex]);
        if (!maskElement || !maskedElement) return null;
        var rectangle = maskRectangle(maskElement, true);
        if (!rectangle || !maskRectangle(maskedElement, false)) return null;
        if (!contour) {
            contour = rectangle;
            orientation = String(rectangle.orientation);
        } else if (!sameMaskPoints(contour.points, rectangle.points)) {
            // A moved or shape-tweened mask stays omitted; a static contour is the whole first slice.
            return null;
        }
    }
    return { maskLayer: layerIndex, maskedLayer: maskedLayerIndex, points: contour.points, orientation: orientation };
}

/**
 * Reads the supported static mask plans of one scope.
 * Symbol timelines keep their existing omission, and a scope with several mask layers keeps it too:
 * one K row names a sibling slot without a mask identity, so two contours could otherwise collide.
 * @param timeline Scope timeline.
 * @param from First exported frame.
 * @param to Last exported frame.
 * @param isStage Whether the scope is the stage.
 * @returns Plans indexed by mask layer index and masked layer index (both point at the same plan).
 */
function readMaskPlans(timeline, from, to, isStage) {
    var plans = [], maskCount = 0, layers = timeline.layers || [];
    if (!isStage) return plans;
    for (var countIndex = 0; countIndex < layers.length; countIndex++) {
        if (layers[countIndex].layerType === "mask") maskCount++;
    }
    if (maskCount !== 1) return plans;
    for (var layerIndex = 0; layerIndex < layers.length; layerIndex++) {
        if (layers[layerIndex].layerType !== "mask") continue;
        var plan = maskPlanFor(layers, layerIndex, from, to);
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
