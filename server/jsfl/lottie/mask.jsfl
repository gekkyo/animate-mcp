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
 * Reads one pose matrix as comparable values.
 * @param matrix Pose matrix object, or null for identity.
 * @returns Six values in a,b,c,d,tx,ty order.
 */
function maskPoseValues(matrix) {
    if (!matrix) return [1, 0, 0, 1, 0, 0];
    return [matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty];
}

/**
 * Reads one element matrix as comparable values, treating a missing matrix as identity.
 * @param element Raw shape element.
 * @returns Six values in a,b,c,d,tx,ty order.
 */
function maskMatrixValues(element) {
    return maskPoseValues(element.matrix);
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
 * Reads the sampled Motion pose of one mask-pair frame, or null when the frame is not part of a
 * sampled Motion span. The sampler records one matrix per span frame through the terminal keyframe;
 * a hold after the span shares the terminal keyframe's start frame and reads that pose.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param scope Library item name, or an empty string for the stage.
 * @param layerIndex Zero-based mask or masked layer index.
 * @param frame Layer frame record.
 * @param frameIndex Zero-based frame being read.
 * @returns Pose matrix, or null when the frame has no sampled Motion pose.
 */
function maskMotionMatrix(state, scope, layerIndex, frame, frameIndex) {
    if (!frame) return null;
    var startFrame = Number(frame.startFrame);
    var sampled = state.motionMatrices[bakeKey(scope, layerIndex, frameIndex)];
    if (sampled) return sampled;
    if (!(startFrame >= 0) || startFrame === frameIndex) return null;
    // A hold of a Motion span reads the keyframe's own sampled pose.
    return state.motionMatrices[bakeKey(scope, layerIndex, startFrame)] || null;
}

/**
 * Tells whether one mask-pair layer has any sampled Motion pose in the exported range, so a plain
 * keyframe after the span can be read as content and its pose compared instead of being dropped.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param scope Library item name, or an empty string for the stage.
 * @param layerIndex Zero-based mask or masked layer index.
 * @param from First exported frame.
 * @param to Last exported frame.
 * @returns True when at least one frame of the layer has a sampled Motion pose.
 */
function maskLayerHasMotionPose(state, scope, layerIndex, from, to) {
    for (var frameIndex = from; frameIndex <= to; frameIndex++) {
        if (state.motionMatrices[bakeKey(scope, layerIndex, frameIndex)]) return true;
    }
    return false;
}

/**
 * Reads the single element a mask pair holds on one frame.
 * A supported static frame holds one raw shape or one readable single-frame Graphic instance; a
 * Shape span's converted frame holds its contour, a Classic span's converted frame holds the
 * instance with its interpolated matrix, and a Motion frame holds its instance with the sampled
 * pose. Any other tween frame or a second element leaves the pair outside the supported subset.
 * @param frame Frame record.
 * @param frameIndex Zero-based frame being read.
 * @param spans Converted Shape spans of the layer, or null.
 * @param classicSpans Converted Classic spans of the layer, or null.
 * @param instanceNeedsSpan Whether a static instance frame is content only as a Classic hold: the
 *     masked layer's moving content is out of the static instance slice.
 * @param layerFrames Frames of the layer, read only when `instanceNeedsSpan` is set.
 * @param allowInstance Whether a symbol instance may be content at all.
 * @param allowMovieClip Whether a one-frame MovieClip instance is accepted (the mask side only; the
 *     masked content keeps the Graphic rule).
 * @param motionPose Sampled Motion pose of this frame, or null outside a sampled Motion span.
 * @param motionLayer Whether the layer has any sampled Motion pose in the exported range.
 * @returns `{ element, instance, matrix }` (matrix is the pose override, or null), or null when the
 *     frame is outside the subset.
 */
function maskContentElement(frame, frameIndex, spans, classicSpans, instanceNeedsSpan, layerFrames, allowInstance,
    allowMovieClip, motionPose, motionLayer) {
    if (!frame) return null;
    var elements = frame.elements;
    if (!elements || elements.length !== 1) return null;
    var element = elements[0], tweenType = frame.tweenType;
    // Mask-side instances are allowed in both scopes; the masked layer's Classic-hold rule plus the
    // span converter's mask-side gate keep masked content on the Graphic rule.
    if (!tweenType || tweenType === "none") {
        if (isRawShape(element)) return { element: element, instance: false, matrix: null };
        if (!allowInstance) return null;
        var staticInstance = maskInstanceEligible(element, allowMovieClip);
        if (staticInstance && (!instanceNeedsSpan || motionLayer ||
            maskContentHold(classicSpans, layerFrames, Number(frame.startFrame)))) {
            return { element: staticInstance, instance: true, matrix: null };
        }
        return null;
    }
    // A Motion span keeps `element.matrix` at its start pose, so the sampled frame pose replaces it
    // (probe verification-runs/mask-tween-probe-rerun7-20261130T034003Z). Motion is sampled, never
    // converted, so an unreadable span stays omitted instead of falling back to the stale matrix.
    if (tweenType === "motion object") {
        if (!motionPose) return null;
        // Only the mask side accepts a MovieClip; masked content keeps the Graphic rule, so the
        // stage's MovieClip allowance must not leak into a Motion span here.
        var motionInstance = maskInstanceEligible(element, allowMovieClip && !instanceNeedsSpan);
        return motionInstance ? { element: motionInstance, instance: true, matrix: motionPose } : null;
    }
    // Shape tween, not Motion/Classic: a Shape span is read from the disposable copy, where
    // conversion makes every span frame its own keyframe with Animate's true intermediate contour
    // (probe verification-runs/mask-shape-tween-probe-20261129T073420Z). Only a span the copy really
    // converted is recorded, so a failed or skipped conversion leaves the pair out.
    if (Number(frame.startFrame) !== frameIndex) return null;
    if (tweenType === "shape") {
        if (!maskSpanAt(spans, frameIndex) || !isRawShape(element)) return null;
        return { element: element, instance: false, matrix: null };
    }
    // A converted Classic keyframe still reports "motion" with its own matrix (probe
    // verification-runs/mask-instance-probe-20261129T090101Z-props); the span record proves the copy
    // converted it rather than the authored frames still holding the start pose.
    if (tweenType === "motion" && maskSpanAt(classicSpans, frameIndex)) {
        var spanInstance = maskInstanceEligible(element, allowMovieClip);
        return spanInstance ? { element: spanInstance, instance: true, matrix: null } : null;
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
 * Reads the bounding box of one contour's vertices and quadratic controls.
 * @param contour Contour record with a points list.
 * @returns `{ left, top, right, bottom }`.
 */
function maskContourBounds(contour) {
    var bounds = { left: null, top: null, right: null, bottom: null };
    for (var pointIndex = 0; pointIndex < contour.points.length; pointIndex++) {
        var point = contour.points[pointIndex];
        for (var coordinate = 0; coordinate + 1 < point.length; coordinate += 2) {
            var x = point[coordinate], y = point[coordinate + 1];
            if (bounds.left === null || x < bounds.left) bounds.left = x;
            if (bounds.right === null || x > bounds.right) bounds.right = x;
            if (bounds.top === null || y < bounds.top) bounds.top = y;
            if (bounds.bottom === null || y > bounds.bottom) bounds.bottom = y;
        }
    }
    return bounds;
}

/**
 * Tells whether one bounding box is contained in another, equal edges included.
 * @param inner Tested box.
 * @param outer Container box.
 * @returns True when the inner box lies inside or on the outer box.
 */
function maskBoundsContained(inner, outer) {
    return inner.left >= outer.left && inner.top >= outer.top &&
        inner.right <= outer.right && inner.bottom <= outer.bottom;
}

/**
 * Tells whether two bounding boxes overlap with positive area; touching edges do not.
 * @param first First box.
 * @param second Second box.
 * @returns True when the boxes share area.
 */
function maskBoundsOverlap(first, second) {
    return Math.min(first.right, second.right) > Math.max(first.left, second.left) &&
        Math.min(first.bottom, second.bottom) > Math.max(first.top, second.top);
}

/**
 * Applies the mask bbox rules to one frame's contour set.
 * A filled contour inside any other contour is an island (nesting depth two), and every hole must
 * sit inside at least one filled contour; otherwise the pair cannot be one union/subtract mask.
 * @param filled Filled contour records.
 * @param holes No-fill hole contour records.
 * @returns True when the set is expressible as additive and subtractive mask entries.
 */
function maskContourSetValid(filled, holes) {
    var allBounds = [], fillBounds = [], holeBounds = [], index;
    for (index = 0; index < filled.length; index++) {
        var filledBounds = maskContourBounds(filled[index]);
        fillBounds.push(filledBounds);
        allBounds.push(filledBounds);
    }
    for (index = 0; index < holes.length; index++) {
        var holeBox = maskContourBounds(holes[index]);
        holeBounds.push(holeBox);
        allBounds.push(holeBox);
    }
    // A fill nested in another contour (a fill or a hole) cannot stay one additive union.
    for (index = 0; index < fillBounds.length; index++) {
        for (var other = 0; other < allBounds.length; other++) {
            if (other === index) continue;
            if (maskBoundsContained(fillBounds[index], allBounds[other])) return false;
        }
    }
    for (index = 0; index < holeBounds.length; index++) {
        var contained = false;
        for (var fillIndex = 0; fillIndex < fillBounds.length; fillIndex++) {
            if (maskBoundsContained(holeBounds[index], fillBounds[fillIndex])) contained = true;
        }
        if (!contained) return false;
    }
    return true;
}

/**
 * Tells whether one contour list keeps its order between two frames.
 * Every entry must overlap its previous-frame counterpart and no other entry; Animate may bake a
 * Shape span's contours in a new order, and pairing by position would morph one into another.
 * @param previous Previous frame's records.
 * @param current Current frame's records.
 * @returns True when the positional pairing is unambiguous.
 */
function maskContourListOrderStable(previous, current) {
    var previousBounds = [], index, other;
    for (index = 0; index < previous.length; index++) previousBounds.push(maskContourBounds(previous[index]));
    for (index = 0; index < current.length; index++) {
        var bounds = maskContourBounds(current[index]);
        if (!maskBoundsOverlap(previousBounds[index], bounds)) return false;
        for (other = 0; other < previousBounds.length; other++) {
            if (other !== index && maskBoundsOverlap(previousBounds[other], bounds)) return false;
        }
    }
    return true;
}

/**
 * Tells whether two frames' contour sets keep a trustworthy entry order.
 * A list with one entry has no order to confuse; several entries must stay put between frames.
 * @param previous Previous frame's contour set.
 * @param current Current frame's contour set.
 * @returns True when every multi-entry list pairs unambiguously.
 */
function maskContourOrderStable(previous, current) {
    if (previous.adds.length > 1 && !maskContourListOrderStable(previous.adds, current.adds)) return false;
    if (previous.subtracts.length > 1 && !maskContourListOrderStable(previous.subtracts, current.subtracts)) {
        return false;
    }
    return true;
}

/**
 * Compares two contour sets (adds and subtracts, in order) exactly.
 * @param left First contour set.
 * @param right Second contour set.
 * @returns True when both sets carry the same contours in the same order.
 */
function sameMaskContourSets(left, right) {
    if (!left || !right) return false;
    if (left.adds.length !== right.adds.length || left.subtracts.length !== right.subtracts.length) return false;
    var index;
    for (index = 0; index < left.adds.length; index++) {
        if (!sameMaskPoints(left.adds[index].points, right.adds[index].points)) return false;
    }
    for (index = 0; index < left.subtracts.length; index++) {
        if (!sameMaskPoints(left.subtracts[index].points, right.subtracts[index].points)) return false;
    }
    return true;
}

/**
 * Reads one mask layer's raw element into additive and subtractive contours.
 * A read kind (a stroke, gradient, hole without a fill) only omits the pair: the mask layer writes
 * no S row, so the caller reports the one `mask` diagnostic for both layers.
 * @param element Raw shape element.
 * @param allowPolygon Whether a straight contour may have any vertex count from 3 up.
 * @returns `{ adds, subtracts }` contour records, or null when unsupported.
 */
function maskContoursOf(element, allowPolygon) {
    var read = readMaskContours(element.contours ? element : element.shape, allowPolygon);
    if (!read || read.kind) return null;
    if (!maskContourSetValid(read.filled, read.holes)) return null;
    return { adds: read.filled, subtracts: read.holes };
}

/**
 * Transforms one cached contour list with a composed matrix, on copies.
 * @param contours Cached contour records in symbol-local coordinates.
 * @param matrix Composed instance ∘ element matrix.
 * @returns Transformed contour records, or null when the matrix is not finite.
 */
function maskInstanceContoursOf(contours, matrix) {
    var transformed = [], index, pointIndex;
    for (index = 0; index < contours.length; index++) {
        var contour = contours[index], points = [];
        for (pointIndex = 0; pointIndex < contour.points.length; pointIndex++) {
            points.push(contour.points[pointIndex].slice(0));
        }
        var record = {
            points: points,
            orientation: String(contour.orientation),
            closed: contour.closed,
            fill: contour.fill
        };
        if (!transformContourMatrix(record, matrix)) return null;
        transformed.push(record);
    }
    return transformed;
}

/**
 * Reads one pose matrix as an object, treating a missing matrix as identity.
 * @param matrix Pose matrix, or null.
 * @returns Matrix object, or null when a component is unreadable.
 */
function maskPoseMatrix(matrix) {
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
 * Reads one element matrix as an object, treating a missing matrix as identity.
 * @param element Animate element.
 * @returns Matrix object, or null when a component is unreadable.
 */
function maskElementMatrix(element) {
    return maskPoseMatrix(element.matrix);
}

/**
 * Reads the local contour set of a mask-pair instance's symbol definition.
 * Requires one normal layer holding one raw shape; the shape may hold several solid contours and
 * interior no-fill holes (the same set the stage raw-shape mask reads). A nested instance, an inner
 * mask or guide, a stroke, a gradient or an island stays outside the mask slice. The definition is
 * cached per item name because every exported frame reads the same shape.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Symbol instance on the mask or masked layer.
 * @returns `{ adds, subtracts, matrix }` in symbol-local coordinates, or null when unsupported.
 */
function maskInstanceShape(state, instance) {
    var maskSymbolShapes = state.maskSymbolShapes, item = instance.libraryItem, key = "$" + item.name;
    if (maskSymbolShapes[key] !== undefined) return maskSymbolShapes[key];
    var shape = null;
    if (maskInstanceEligible(instance, true)) {
        var layers = item.timeline.layers || [];
        var layer = layers.length === 1 ? layers[0] : null;
        var frame = layer && layer.frames ? layer.frames[0] : null;
        var elements = frame && frame.elements;
        if (layer && layer.layerType === "normal" && elements && elements.length === 1 && isRawShape(elements[0])) {
            var element = elements[0];
            var read = readMaskContours(element.contours ? element : element.shape, false);
            var matrix = maskElementMatrix(element);
            if (read && !read.kind && matrix && maskContourSetValid(read.filled, read.holes)) {
                shape = { adds: read.filled, subtracts: read.holes, matrix: matrix };
            }
        }
    }
    maskSymbolShapes[key] = shape;
    return shape;
}

/**
 * Places one instance's symbol contour set in its parent coordinates.
 * The instance matrix places the symbol and the inner element matrix places its raw shape, so every
 * contour is transformed by the composed matrix. The published multi-contour and hole behaviour is
 * probe verification-runs/mask-instance-multi-probe-rerun-20261130T073619Z.
 * The stage keeps the HEAD single-contour instance slice; the multi-contour/hole form is
 * symbol-scope only.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Symbol instance on the mask layer.
 * @param poseMatrix Sampled Motion pose to place the instance with, or null for `instance.matrix`.
 * @param isStage Whether the mask layer belongs to the stage timeline.
 * @returns `{ adds, subtracts }` contour sets in parent coordinates, or null when unsupported.
 */
function maskInstanceContours(state, instance, poseMatrix, isStage) {
    var shape = maskInstanceShape(state, instance);
    if (!shape) return null;
    if (isStage && (shape.adds.length !== 1 || shape.subtracts.length)) return null;
    var instanceMatrix = poseMatrix ? maskPoseMatrix(poseMatrix) : maskElementMatrix(instance);
    if (!instanceMatrix) return null;
    var matrix = composeInstanceMatrix(instanceMatrix, shape.matrix);
    if (!matrix) return null;
    var adds = maskInstanceContoursOf(shape.adds, matrix);
    var subtracts = maskInstanceContoursOf(shape.subtracts, matrix);
    if (!adds || !subtracts) return null;
    return { adds: adds, subtracts: subtracts };
}

/**
 * Places one masked content instance's single symbol contour in its parent coordinates.
 * Masked content keeps the single-contour rule; a definition with a hole or several contours is
 * outside the content slice even though the mask side accepts it.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Symbol instance on the masked layer.
 * @param poseMatrix Sampled Motion pose to place the instance with, or null for `instance.matrix`.
 * @returns Rectangle record with transformed points, closed/fill kept for a shape row, or null.
 */
function maskInstanceRectangle(state, instance, poseMatrix) {
    var shape = maskInstanceShape(state, instance);
    if (!shape || shape.adds.length !== 1 || shape.subtracts.length) return null;
    var instanceMatrix = poseMatrix ? maskPoseMatrix(poseMatrix) : maskElementMatrix(instance);
    if (!instanceMatrix) return null;
    var matrix = composeInstanceMatrix(instanceMatrix, shape.matrix);
    if (!matrix) return null;
    var transformed = maskInstanceContoursOf([shape.adds[0]], matrix);
    return transformed ? transformed[0] : null;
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
 * @param isStage Whether the scope is the stage (a Shape span is stage-only; both scopes accept a
 *     Classic instance span and a static mask instance, and only a symbol scope composes a raw
 *     shape's element matrix because the stage reads raw contours in stage coordinates).
 * @param scope Library item name, or an empty string for the stage.
 * @returns Plan with one contour per exported frame, or null when the mask is unsupported.
 */
function maskContoursFor(state, layers, layerIndex, from, to, isStage, scope) {
    var layer = layers[layerIndex], parent = null;
    try {
        parent = layer.parentLayer || null;
    } catch (parentError) {
        // An unreadable relationship cannot prove this mask is the top of its stack.
        return null;
    }
    // A folder parent groups the layer without masking it; every other parent is a mask-on-mask.
    if (parent && parent.layerType !== "folder") return null;
    // A converted span is read one keyframe at a time, so its frames may change contour per frame.
    // A Classic instance span is converted in both scopes; a Shape span, whose contour may carry
    // any straight vertex count, stays stage-only. A Motion span is sampled in both scopes.
    var spans = isStage ? (state.maskShapeSpans[maskSpanKey(scope, layerIndex)] || null) : null;
    var classicSpans = state.maskClassicSpans[maskSpanKey(scope, layerIndex)] || null;
    var contours = {}, first = null, previous = null, firstInstanceName = null, instanceMask = null;
    for (var frameIndex = from; frameIndex <= to; frameIndex++) {
        var maskFrame = layer.frames[frameIndex];
        var motionPose = maskMotionMatrix(state, scope, layerIndex, maskFrame, frameIndex);
        // A mask layer accepts a static Graphic or one-frame MovieClip instance in either scope, a
        // Classic instance span the copy converted, and a Motion span the sampler read. Evidence:
        // verification-runs/mask-symbol-instance-probe-20261129T235217Z (static) and
        // verification-runs/mask-tween-probe-rerun7-20261130T034003Z (Classic and Motion).
        var maskEntry = maskContentElement(maskFrame, frameIndex, spans, classicSpans, false, null, true, true,
            motionPose, false);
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
        // A Motion span is animated in both scopes; its sampled pose replaced the stale matrix.
        if (motionPose) span = true;
        // A Classic span inside a symbol is probed for a translation only (Animate's own
        // createMotionTween matrix is identity + tx/ty), so a rotation or scale tween there stays
        // outside the slice; the stage reads any converted pose per frame.
        if (!isStage && span && maskEntry.instance && !isTranslationMatrix(maskEntry.element.matrix)) return null;
        // A Motion mask is probed for a translation only in both scopes; a rotation or scale span
        // there (the terminal keyframe included) stays outside the slice.
        if (motionPose && !isTranslationMatrix(motionPose)) return null;
        var contourSet = null;
        if (maskEntry.instance) {
            contourSet = maskInstanceContours(state, maskEntry.element, maskEntry.matrix, isStage);
        } else {
            // A raw mask keeps every solid fill as an add entry and every interior no-fill contour as
            // a subtract entry; a Shape span's converted frame may carry a different vertex count.
            contourSet = maskContoursOf(maskEntry.element, !!span);
        }
        if (!contourSet) return null;
        if (!isStage && !maskEntry.instance) {
            // A symbol raw shape's element matrix places it in symbol-local space; extraction applies
            // the same translation to the masked content's S row, so the K contour must match it.
            // An instance mask composes its own matrix in maskInstanceContours, so it skips this.
            // The stage reads both in stage coordinates and ignores the element matrix (its S row
            // does too), so only a symbol scope composes it. A scaling/rotating element matrix or a
            // pose that changes on a plain keyframe stays out of the proven slice; a per-frame
            // matrix change is still caught below because it changes the transformed contour set.
            // unverified: the symbol mask probe read identity element matrices only; applying a
            // non-zero DOMShape translation here mirrors the live-probed normal symbol shape row.
            var elementMatrix = maskEntry.element.matrix ? maskElementMatrix(maskEntry.element) : null;
            if (maskEntry.element.matrix && (!elementMatrix || !isTranslationMatrix(elementMatrix))) return null;
            if (elementMatrix) {
                for (var addIndex = 0; addIndex < contourSet.adds.length; addIndex++) {
                    if (!transformContourMatrix(contourSet.adds[addIndex], elementMatrix)) return null;
                }
                for (var subtractIndex = 0; subtractIndex < contourSet.subtracts.length; subtractIndex++) {
                    if (!transformContourMatrix(contourSet.subtracts[subtractIndex], elementMatrix)) return null;
                }
            }
        }
        if (!first) {
            first = contourSet;
        } else if (
            contourSet.adds.length !== first.adds.length ||
            contourSet.subtracts.length !== first.subtracts.length
        ) {
            // Every baked frame must keep the same add/subtract counts: one mask cannot change shape
            // count mid-span.
            return null;
        } else if (span) {
            // A Shape span morphs each contour; a list with several entries keeps its order only
            // when each entry still overlaps its previous-frame counterpart.
            if (previous && !maskContourOrderStable(previous, contourSet)) return null;
        } else if (!sameMaskContourSets(first, contourSet)) {
            // A moved or keyframed mask outside a span stays omitted; only a span is animated. A frame
            // inside a converted span's terminal hold names that span through its startFrame, so it
            // takes the span branch above and is not compared here.
            return null;
        }
        previous = contourSet;
        contours[frameIndex] = contourSet;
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
 * @param isStage Whether the scope is the stage (a masked-layer MovieClip instance is accepted
 *     there; both scopes accept a Classic Graphic-content span).
 * @param scope Library item name, or an empty string for the stage.
 * @returns Pair plan with the shared contours and, for a moving Graphic instance, one rectangle per
 *     exported frame, or null when the masked layer is unsupported.
 */
function maskContentPlanFor(state, layers, maskLayerIndex, maskedLayerIndex, contours, from, to, isStage, scope) {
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
    var maskedSpans = state.maskClassicSpans[maskSpanKey(scope, maskedLayerIndex)] || null;
    var maskedMotion = maskLayerHasMotionPose(state, scope, maskedLayerIndex, from, to);
    var contents = null, firstMasked = false, firstMaskedPoints = null, firstMaskedMatrix = null;
    var contentInstance = undefined, contentName = null, contentPose = null, contentTweened = false;
    for (var frameIndex = from; frameIndex <= to; frameIndex++) {
        var maskedFrame = maskedLayer.frames[frameIndex];
        var motionPose = maskMotionMatrix(state, scope, maskedLayerIndex, maskedFrame, frameIndex);
        // A Classic or Motion Graphic-content span reads in both scopes; only the stage also accepts
        // a one-frame MovieClip as masked content.
        var maskedEntry = maskContentElement(maskedFrame, frameIndex, null, maskedSpans, true, maskedLayer.frames,
            true, isStage, motionPose, maskedMotion);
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
            // The converted span owns its frames' poses and a Motion span's sampled pose replaces
            // the stale element matrix. Every other instance frame is a static hold: it must repeat
            // the previous pose, except the terminal keyframe a converted span ends on.
            var contentRectangle = maskInstanceRectangle(state, maskedEntry.element, maskedEntry.matrix);
            if (!contentRectangle || instanceAlpha(maskedEntry.element) !== 100) return null;
            // A Motion content span is probed for a translation only in both scopes, terminal
            // keyframe and holds included; a symbol Classic span is likewise symbol-translation only.
            if (motionPose && !isTranslationMatrix(motionPose)) return null;
            var keyframeTweened = !!maskSpanAt(maskedSpans, Number(maskedFrame.startFrame));
            if (!isStage && keyframeTweened && !isTranslationMatrix(maskedEntry.element.matrix)) return null;
            var frameTweened = !!motionPose ||
                (!!maskSpanAt(maskedSpans, frameIndex) && maskedFrame.tweenType === "motion");
            var contentMatrix = maskedEntry.matrix ? maskPoseValues(maskedEntry.matrix)
                : maskMatrixValues(maskedEntry.element);
            if (!frameTweened) {
                var terminalAfterTween = contentTweened && keyframeTweened;
                if (contentPose !== null && !terminalAfterTween && !sameMaskMatrix(contentPose, contentMatrix)) {
                    // A pose jump on a plain keyframe is frame-by-frame content, not a moving tween.
                    return null;
                }
            }
            contentPose = contentMatrix;
            contentTweened = frameTweened;
            contents = contents || {};
            contents[frameIndex] = contentRectangle;
        } else {
            maskedRectangle = maskRectangle(maskedEntry.element, false);
            maskedMatrix = maskMatrixValues(maskedEntry.element);
            if (!maskedRectangle) return null;
            // A symbol-scope S row only applies a translation matrix; a non-translation element
            // matrix would be diagnosed and drop the slot, orphaning this K contour. The stage
            // reads raw contours in stage coordinates and ignores the matrix, so it keeps its pair.
            if (!isStage && maskedEntry.element.matrix && !isTranslationMatrix(maskedEntry.element.matrix)) {
                return null;
            }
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
 * The static raw-shape subset reads in the stage and a symbol definition alike: each mask layer may
 * cover every masked layer directly beneath it, and a scope may hold several independent mask stacks;
 * every pair is planned on its own, so an unsupported pair keeps its `mask` diagnostic without
 * dropping the others. A Classic instance span on either layer converts in both scopes, while a Shape
 * span stays stage-only. Symbol scopes read and write symbol-local coordinates; only they compose a
 * raw shape's element matrix, because the stage ignores it.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param timeline Scope timeline.
 * @param from First exported frame.
 * @param to Last exported frame.
 * @param isStage Whether the scope is the stage.
 * @param scope Library item name, or an empty string for the stage.
 * @returns Plans indexed by mask layer index (one per supported mask layer) and by masked layer
 *     index (one pair plan per supported pair).
 */
function readMaskPlans(state, timeline, from, to, isStage, scope) {
    var plans = [], layers = timeline.layers || [];
    for (var layerIndex = 0; layerIndex < layers.length; layerIndex++) {
        if (layers[layerIndex].layerType !== "mask") continue;
        var maskPlan = maskContoursFor(state, layers, layerIndex, from, to, isStage, scope);
        if (!maskPlan) continue;
        var maskedLayers = [];
        for (var maskedIndex = layerIndex + 1;
            maskedIndex < layers.length && layers[maskedIndex].layerType === "masked";
            maskedIndex++) {
            var plan = maskContentPlanFor(state, layers, layerIndex, maskedIndex, maskPlan.contours, from, to,
                isStage, scope);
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
