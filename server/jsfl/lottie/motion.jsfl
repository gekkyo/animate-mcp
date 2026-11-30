// @requires lottie/symbol
/**
 * Tells whether a Motion object XML animates only position, rotation, scale and instance alpha.
 * @param xml Motion object XML.
 * @param alphaSupported Whether the span's start element uses colorMode "alpha".
 * @returns True when every other channel stays at its default and no keyframe roves.
 */
function motionChannelsSupported(xml, alphaSupported) {
    if ((xml.match(/orientToPath="([^"]+)"/) || [])[1] === "1") return false;
    // A roving keyframe moves its own timing along a path; curve output for that is not probed.
    if (xml.indexOf('roving="1"') >= 0) return false;
    var allowed = { Motion_X: true, Motion_Y: true, Rotation_Z: true, Scale_X: true, Scale_Y: true };
    var defaults = { Depth: 0, Skew_X: 0, Skew_Y: 0, Alpha_Amount: 100, Brightness_Amount: 0,
        Tint_Amount: 0, Blur_BlurX: 0, Blur_BlurY: 0, Glow_BlurX: 0, Glow_BlurY: 0, Glow_Strength: 0,
        DropShadow_BlurX: 0, DropShadow_BlurY: 0, DropShadow_Strength: 0, DropShadow_Distance: 0,
        DropShadow_Angle: 0 };
    var expression = /<Property\s[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/Property>/g, match;
    while ((match = expression.exec(xml))) {
        var id = match[1];
        if (allowed[id]) continue;
        var keyframes = match[2].match(/<Keyframe[^>]*\/>/g) || [];
        // Alpha is supported only through the instance alpha color mode; a constant 100 is a no-op.
        if (id === "Alpha_Amount" && alphaSupported) continue;
        if (keyframes.length > 1) return false;
        if (keyframes.length === 1) {
            var anchor = Number((keyframes[0].match(/anchor="[^,]+,([^"]+)"/) || [])[1]);
            var expected = defaults[id] === undefined ? 0 : defaults[id];
            // Colour channels use a value attribute instead of an anchor; any such key is unsupported.
            if (!isFinite(anchor) || Math.abs(anchor - expected) > 0.001) return false;
        }
    }
    return true;
}

/**
 * Reads one Motion property's keyframes, with absolute anchor and handle values.
 * @param xml Motion object XML.
 * @param id Property id.
 * @returns Keyframes in time order, or null when the property is missing/unreadable.
 */
function motionChannelKeyframes(xml, id) {
    var startTag = xml.indexOf('id="' + id + '"');
    if (startTag < 0) return null;
    var endTag = xml.indexOf("</Property>", startTag);
    if (endTag < 0) return null;
    var block = xml.slice(xml.lastIndexOf("<Property", startTag), endTag);
    var expression = /<Keyframe\b([^>]*)\/>/g, match, keys = [];
    while ((match = expression.exec(block))) {
        var attributes = match[1];
        var timeMatch = /timevalue="(-?[0-9.]+)"/.exec(attributes);
        var anchorMatch = /anchor="[^,]*,(-?[0-9.]+)"/.exec(attributes);
        var nextMatch = /next="(-?[0-9.]+),(-?[0-9.]+)"/.exec(attributes);
        var previousMatch = /previous="(-?[0-9.]+),(-?[0-9.]+)"/.exec(attributes);
        if (!timeMatch || !anchorMatch) return null;
        var anchor = Number(anchorMatch[1]);
        keys.push({
            time: Number(timeMatch[1]),
            value: anchor,
            nextTime: nextMatch ? Number(nextMatch[1]) : 0,
            nextValue: nextMatch ? Number(nextMatch[2]) : anchor,
            previousTime: previousMatch ? Number(previousMatch[1]) : 0,
            previousValue: previousMatch ? Number(previousMatch[2]) : anchor
        });
    }
    if (!keys.length) return null;
    keys.sort(function (left, right) { return left.time - right.time; });
    return keys;
}

/**
 * Builds a Lottie-normalized alpha curve from Motion XML keys, or null when it must bake.
 * @param keys Keys from motionChannelKeyframes.
 * @param spanStart First span frame.
 * @param units TimeScale units per frame.
 * @param from First exported scope frame.
 * @param to Last exported scope frame.
 * @returns Curve keys with frame-relative handles, or null to keep the hold-key bake.
 */
function motionAlphaCurveFromKeys(keys, spanStart, units, from, to) {
    if (!keys || keys.length < 2 || !(units > 0)) return null;
    var curveKeys = [], index;
    for (index = 0; index < keys.length; index++) {
        curveKeys.push({
            frame: spanStart + keys[index].time / units,
            value: clampPercent(keys[index].value),
            nextDelta: keys[index].nextTime / units,
            nextValue: keys[index].nextValue,
            previousDelta: keys[index].previousTime / units,
            previousValue: keys[index].previousValue
        });
    }
    var firstFrame = curveKeys[0].frame, lastFrame = curveKeys[curveKeys.length - 1].frame;
    // A span reaching outside the exported range cannot be written as scope-local keys; bake it.
    if (firstFrame < from - 1e-6 || lastFrame > to + 1e-6 || Math.floor(firstFrame) !== firstFrame) return null;
    for (index = 0; index < curveKeys.length; index++) {
        var key = curveKeys[index];
        if (!isFinite(key.value) || !isFinite(key.nextDelta) || !isFinite(key.previousDelta) ||
            (index > 0 && !(key.frame > curveKeys[index - 1].frame))) return null;
    }
    // Lottie handles are segment-relative; a time handle outside its segment cannot be written.
    for (index = 0; index < curveKeys.length - 1; index++) {
        var current = curveKeys[index], next = curveKeys[index + 1];
        var duration = next.frame - current.frame;
        if (!(duration > 0) || current.nextDelta < -0.001 || current.nextDelta > duration + 0.001 ||
            next.previousDelta > 0.001 || next.previousDelta < -duration - 0.001) return null;
    }
    // These keys are the same cubic the per-frame samples came from (the probe measured the
    // normalized curve equal to the XML bake to ~3e-14), so the guard above is the only refusal.
    return curveKeys;
}

/**
 * Tells whether a Motion channel has more than one distinct value.
 * @param keys Keys from motionChannelKeyframes.
 * @returns True when any key value differs from the first.
 */
function motionChannelAnimates(keys) {
    if (!keys || keys.length < 2) return false;
    for (var index = 0; index < keys.length; index++) {
        if (Math.abs(keys[index].value - keys[0].value) > 1e-9) return true;
        if (index === keys.length - 1) continue;
        // A handle outside its segment's value range overshoots: the channel animates even
        // when both anchors are equal.
        var low = Math.min(keys[index].value, keys[index + 1].value);
        var high = Math.max(keys[index].value, keys[index + 1].value);
        if (keys[index].nextValue < low - 1e-9 || keys[index].nextValue > high + 1e-9 ||
            keys[index + 1].previousValue < low - 1e-9 || keys[index + 1].previousValue > high + 1e-9) {
            return true;
        }
    }
    return false;
}

/**
 * Builds frame-relative curve keys for one Motion channel, or null when they cannot be written.
 * @param keys Keys from motionChannelKeyframes.
 * @param spanStart First span frame.
 * @param units TimeScale units per frame.
 * @param from First exported scope frame.
 * @param spanEnd Last span frame (the terminal keyframe).
 * @returns Curve keys, or null to bake the property.
 */
function motionChannelFrameKeys(keys, spanStart, units, from, spanEnd) {
    if (!keys || keys.length < 2 || !(units > 0)) return null;
    var result = [], index;
    for (index = 0; index < keys.length; index++) {
        var frame = spanStart + keys[index].time / units;
        if (!isFinite(frame) || !isFinite(keys[index].value) || !isFinite(keys[index].nextTime) ||
            !isFinite(keys[index].previousTime) || !isFinite(keys[index].nextValue) ||
            !isFinite(keys[index].previousValue)) return null;
        result.push({ frame: frame, value: keys[index].value, nextDelta: keys[index].nextTime / units,
            nextValue: keys[index].nextValue, previousDelta: keys[index].previousTime / units,
            previousValue: keys[index].previousValue });
    }
    if (result[0].frame < from - 1e-6 || Math.abs(result[result.length - 1].frame - spanEnd) > 1e-6 ||
        Math.floor(result[0].frame) !== result[0].frame) return null;
    for (index = 1; index < result.length; index++) {
        if (!(result[index].frame > result[index - 1].frame)) return null;
    }
    for (index = 0; index < result.length - 1; index++) {
        var duration = result[index + 1].frame - result[index].frame;
        if (!(duration > 0) || result[index].nextDelta < -0.001 ||
            result[index].nextDelta > duration + 0.001 || result[index + 1].previousDelta > 0.001 ||
            result[index + 1].previousDelta < -duration - 0.001) return null;
    }
    return result;
}

/**
 * Compares two channels' normalized curves; Lottie p/s carry one easing for both dimensions.
 * @param keysX X channel frame keys.
 * @param keysY Y channel frame keys.
 * @returns True when both dimensions share one normalized curve.
 */
function motionCurvesIdentical(keysX, keysY) {
    if (!keysX || !keysY || keysX.length !== keysY.length) return false;
    for (var index = 0; index < keysX.length; index++) {
        if (Math.abs(keysX[index].frame - keysY[index].frame) > 1e-6) return false;
        if (index === keysX.length - 1) continue;
        var duration = keysX[index + 1].frame - keysX[index].frame;
        if (!(duration > 0) || Math.abs(keysX[index].nextDelta - keysY[index].nextDelta) > 1e-4 * duration ||
            Math.abs(keysX[index + 1].previousDelta - keysY[index + 1].previousDelta) > 1e-4 * duration) {
            return false;
        }
        var deltaX = keysX[index + 1].value - keysX[index].value;
        var deltaY = keysY[index + 1].value - keysY[index].value;
        var flatX = Math.abs(deltaX) < 1e-9, flatY = Math.abs(deltaY) < 1e-9;
        // A flat dimension borrows the moving one's easing; both flat is a hold segment.
        if (flatX || flatY) continue;
        if (Math.abs((keysX[index].nextValue - keysX[index].value) / deltaX -
            (keysY[index].nextValue - keysY[index].value) / deltaY) > 1e-4) return false;
        if (Math.abs((keysX[index + 1].previousValue - keysX[index].value) / deltaX -
            (keysY[index + 1].previousValue - keysY[index].value) / deltaY) > 1e-4) return false;
    }
    return true;
}

/**
 * Combines two identical-curve channels into one position or scale key list.
 * @param keysX X channel frame keys.
 * @param keysY Y channel frame keys.
 * @param offset Constant added to both values (the span-start transform point), or null.
 * @returns Combined keys for the M row.
 */
function motionCombineCurves(keysX, keysY, offset) {
    var keys = [], offsetX = offset ? offset.x : 0, offsetY = offset ? offset.y : 0;
    for (var index = 0; index < keysX.length; index++) {
        keys.push({
            frame: keysX[index].frame,
            x: keysX[index].value + offsetX, y: keysY[index].value + offsetY,
            nextDelta: keysX[index].nextDelta,
            nextX: keysX[index].nextValue + offsetX, nextY: keysY[index].nextValue + offsetY,
            previousDelta: keysX[index].previousDelta,
            previousX: keysX[index].previousValue + offsetX, previousY: keysY[index].previousValue + offsetY
        });
    }
    return keys;
}

/**
 * Wraps one rotation channel as M-row keys (the unused y ordinate stays 0).
 * @param keys Rotation channel frame keys.
 * @returns Rotation keys for the M row.
 */
function motionSingleCurve(keys) {
    var result = [];
    for (var index = 0; index < keys.length; index++) {
        result.push({ frame: keys[index].frame, x: keys[index].value, y: 0,
            nextDelta: keys[index].nextDelta, nextX: keys[index].nextValue, nextY: 0,
            previousDelta: keys[index].previousDelta, previousX: keys[index].previousValue, previousY: 0 });
    }
    return result;
}

/**
 * Builds per-frame hold keys for one baked Motion transform property.
 * @param poses Per-frame live element poses from the span start.
 * @param spanStart First span frame.
 * @param localT Transform point in symbol-local coordinates.
 * @param property "p", "r" or "s".
 * @returns Hold keys for the M row.
 */
function motionBakeTransform(poses, spanStart, localT, property) {
    var keys = [];
    for (var index = 0; index < poses.length; index++) {
        var pose = poses[index], frame = spanStart + index;
        if (property === "p") {
            var radians = pose.rotation * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
            keys.push({ frame: frame,
                x: pose.x + localT.x * pose.scaleX * cos - localT.y * pose.scaleY * sin,
                y: pose.y + localT.x * pose.scaleX * sin + localT.y * pose.scaleY * cos, hold: true });
        } else if (property === "r") {
            keys.push({ frame: frame, x: pose.rotation, y: 0, hold: true });
        } else {
            keys.push({ frame: frame, x: pose.scaleX * 100, y: pose.scaleY * 100, hold: true });
        }
    }
    return keys;
}

/**
 * Builds one Motion span's transform curves and bakes, or null when the span must stay flattened.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param xml Motion object XML.
 * @param element Span-start element.
 * @param poses Per-frame live element poses from the span start.
 * @param spanStart First span frame.
 * @param spanEnd Last span frame (the terminal keyframe).
 * @param units TimeScale units per frame.
 * @param from First exported scope frame.
 * @param to Last exported scope frame.
 * @returns Transform data with p/r/s curves or bakes, or null.
 */
function motionTransformFromSpan(state, xml, element, poses, spanStart, spanEnd, units, from, to) {
    if (!element || !element.libraryItem || !(units > 0) || poses.length !== spanEnd - spanStart + 1) return null;
    // A span reaching outside the exported range cannot be written as scope-local keys; bake it.
    if (spanEnd > to) return null;
    // A mirrored frame reads a non-finite rotation; the existing mirror-aware flatten handles it.
    for (var poseIndex = 0; poseIndex < poses.length; poseIndex++) {
        if (!isFinite(poses[poseIndex].rotation) || !(poses[poseIndex].scaleX > 0) ||
            !(poses[poseIndex].scaleY > 0)) return null;
    }
    var timeMap = /<TimeMap\s+strength="([0-9.]+)"/.exec(xml);
    if (timeMap && Math.abs(Number(timeMap[1])) > 1e-6) return null;
    var bounds = symbolBounds(state, element.libraryItem, {});
    if (!bounds) return null;
    var pctX = Number((xml.match(/xformPtXOffsetPct="([^"]+)"/) || [])[1]);
    var pctY = Number((xml.match(/xformPtYOffsetPct="([^"]+)"/) || [])[1]);
    if (!isFinite(pctX)) pctX = 0.5;
    if (!isFinite(pctY)) pctY = 0.5;
    var localT = { x: bounds.minX + (bounds.maxX - bounds.minX) * pctX,
        y: bounds.minY + (bounds.maxY - bounds.minY) * pctY };
    var startPoint = motionBakeTransform([poses[0]], spanStart, localT, "p")[0];
    var t0 = { x: startPoint.x, y: startPoint.y };
    var keysX = motionChannelKeyframes(xml, "Motion_X");
    var keysY = motionChannelKeyframes(xml, "Motion_Y");
    var keysR = motionChannelKeyframes(xml, "Rotation_Z");
    var keysSX = motionChannelKeyframes(xml, "Scale_X");
    var keysSY = motionChannelKeyframes(xml, "Scale_Y");
    var curveX = keysX ? motionChannelFrameKeys(keysX, spanStart, units, from, spanEnd) : null;
    var curveY = keysY ? motionChannelFrameKeys(keysY, spanStart, units, from, spanEnd) : null;
    var curveR = keysR ? motionChannelFrameKeys(keysR, spanStart, units, from, spanEnd) : null;
    var curveSX = keysSX ? motionChannelFrameKeys(keysSX, spanStart, units, from, spanEnd) : null;
    var curveSY = keysSY ? motionChannelFrameKeys(keysSY, spanStart, units, from, spanEnd) : null;
    var pCurve = curveX && curveY && motionCurvesIdentical(curveX, curveY) ?
        motionCombineCurves(curveX, curveY, t0) : null;
    var sCurve = curveSX && curveSY && motionCurvesIdentical(curveSX, curveSY) ?
        motionCombineCurves(curveSX, curveSY, null) : null;
    var rCurve = curveR ? motionSingleCurve(curveR) : null;
    if (!pCurve && !rCurve && !sCurve) return null;
    // The pivot is estimated from the symbol bounds, so verify the whole model against the live
    // poses before trusting a curve; a wrong pivot or channel evaluation bakes the span instead.
    // Measured residual on the probe is ~0.1 px / 0.0014 deg / 0.00008 scale.
    var MOTION_TRANSFORM_POSITION_TOLERANCE = 0.5;
    var MOTION_TRANSFORM_ROTATION_TOLERANCE = 0.01;
    var MOTION_TRANSFORM_SCALE_TOLERANCE = 0.001;
    // The terminal keyframe is a plain pose Animate stores with its own rounding, so verify the
    // Motion interpolation frames only.
    for (var checkIndex = 0; checkIndex < poses.length - 1; checkIndex++) {
        var checkPose = poses[checkIndex], checkTime = checkIndex * units;
        var checkRotation = keysR ? motionChannelValue(keysR, checkTime) : null;
        var checkScaleX = keysSX ? motionChannelValue(keysSX, checkTime) : null;
        var checkScaleY = keysSY ? motionChannelValue(keysSY, checkTime) : null;
        if (checkRotation === null || checkScaleX === null || checkScaleY === null) return null;
        if (Math.abs(checkRotation - checkPose.rotation) > MOTION_TRANSFORM_ROTATION_TOLERANCE ||
            Math.abs(checkScaleX / 100 - checkPose.scaleX) > MOTION_TRANSFORM_SCALE_TOLERANCE ||
            Math.abs(checkScaleY / 100 - checkPose.scaleY) > MOTION_TRANSFORM_SCALE_TOLERANCE) return null;
        if (pCurve) {
            var checkX = motionChannelValue(keysX, checkTime);
            var checkY = motionChannelValue(keysY, checkTime);
            if (checkX === null || checkY === null) return null;
            var checkRadians = checkRotation * Math.PI / 180;
            var checkCos = Math.cos(checkRadians), checkSin = Math.sin(checkRadians);
            var checkPoint = { x: t0.x + checkX, y: t0.y + checkY };
            var predictedX = checkPoint.x - (localT.x * checkCos - localT.y * checkSin) * (checkScaleX / 100);
            var predictedY = checkPoint.y - (localT.x * checkSin + localT.y * checkCos) * (checkScaleY / 100);
            if (Math.abs(predictedX - checkPose.x) > MOTION_TRANSFORM_POSITION_TOLERANCE ||
                Math.abs(predictedY - checkPose.y) > MOTION_TRANSFORM_POSITION_TOLERANCE) return null;
        }
    }
    var viewport = symbolViewportOffset(state, element.libraryItem);
    return {
        start: spanStart,
        end: spanEnd,
        anchor: { x: localT.x + viewport.x, y: localT.y + viewport.y },
        curves: { p: pCurve, r: rCurve, s: sCurve },
        bakes: {
            p: pCurve ? null : motionBakeTransform(poses, spanStart, localT, "p"),
            r: rCurve ? null : motionBakeTransform(poses, spanStart, localT, "r"),
            s: sCurve ? null : motionBakeTransform(poses, spanStart, localT, "s")
        }
    };
}

/**
 * Evaluates one cubic Bezier ordinate.
 * @param start First control value.
 * @param controlA First inner control value.
 * @param controlB Second inner control value.
 * @param end Last control value.
 * @param u Curve parameter.
 * @returns Ordinate at u.
 */
function cubicValue(start, controlA, controlB, end, u) {
    var inverse = 1 - u;
    return inverse * inverse * inverse * start + 3 * inverse * inverse * u * controlA +
        3 * inverse * u * u * controlB + u * u * u * end;
}

/**
 * Evaluates a Motion property's curve at one span time (the DOM reads do not interpolate alpha).
 * @param keys Keyframes from motionChannelKeyframes.
 * @param time Span time in TimeScale units.
 * @returns Interpolated value, or null for a malformed curve.
 */
function motionChannelValue(keys, time) {
    if (!keys || !keys.length) return null;
    if (keys.length === 1 || time <= keys[0].time) return keys[0].value;
    if (time >= keys[keys.length - 1].time) return keys[keys.length - 1].value;
    var index = 0;
    while (index < keys.length - 1 && keys[index + 1].time <= time) index++;
    var first = keys[index], second = keys[index + 1];
    var duration = second.time - first.time;
    if (!(duration > 0)) return second.value;
    // Clamp the handles into the segment so the time curve stays monotonic.
    var firstControl = first.time + Math.max(0, Math.min(duration, first.nextTime));
    var secondControl = second.time + Math.max(-duration, Math.min(0, second.previousTime));
    var low = 0, high = 1;
    for (var step = 0; step < 40; step++) {
        var middle = (low + high) / 2;
        if (cubicValue(first.time, firstControl, secondControl, second.time, middle) < time) low = middle;
        else high = middle;
    }
    return cubicValue(first.value, first.nextValue, second.previousValue, second.value, (low + high) / 2);
}

/**
 * Builds an instance matrix from a live Motion frame (the element matrix read stays stale).
 * @param element Animate symbol instance at the current frame.
 * @returns Matrix, or null when a property is unreadable.
 */
function motionElementMatrix(element) {
    var x = Number(element.x), y = Number(element.y);
    var rotation = Number(element.rotation);
    var sx = element.scaleX === undefined ? 1 : Number(element.scaleX);
    var sy = element.scaleY === undefined ? 1 : Number(element.scaleY);
    if (!isFinite(x) || !isFinite(y) || !isFinite(sx) || !isFinite(sy)) return null;
    if (!isFinite(rotation)) {
        // A mirrored Motion frame (negative scale) reads rotation NaN and carries the flip in the two
        // axis angles: a -1 Scale_X reads skewX 0 / skewY 180, a -1 Scale_Y reads 180 / 0, and a
        // -1 Scale_X with a 30 deg rotation reads 29.86 / -150.14, with positive scale magnitudes
        // (probe: docs/animate-quirks.md Motion item). Decompose the angles like a skew.
        var skewX = Number(element.skewX), skewY = Number(element.skewY);
        if (!isFinite(skewX) || !isFinite(skewY)) return null;
        var skewXRadians = skewX * Math.PI / 180, skewYRadians = skewY * Math.PI / 180;
        return { a: sx * Math.cos(skewYRadians), b: sx * Math.sin(skewYRadians),
            c: -sy * Math.sin(skewXRadians), d: sy * Math.cos(skewXRadians), tx: x, ty: y };
    }
    var radians = rotation * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
    return { a: sx * cos, b: sx * sin, c: -sy * sin, d: sy * cos, tx: x, ty: y };
}

/**
 * Saves a timeline's frame, layer and selection before a probe changes them.
 * @param probeTimeline Timeline to save.
 * @returns State to pass to restoreTimelineState.
 */
function saveTimelineProbe(probeTimeline) {
    return {
        layer: probeTimeline.currentLayer,
        frame: probeTimeline.currentFrame,
        selection: typeof probeTimeline.getSelectedFrames === "function" ? probeTimeline.getSelectedFrames() : null
    };
}

/**
 * Restores the frame, layer and selection saved by saveTimelineProbe.
 * @param probeTimeline Timeline to restore.
 * @param savedState State saved by saveTimelineProbe.
 */
function restoreTimelineProbe(probeTimeline, savedState) {
    probeTimeline.currentLayer = savedState.layer;
    probeTimeline.currentFrame = savedState.frame;
    if (typeof probeTimeline.setSelectedFrames !== "function") return;
    if (savedState.selection && savedState.selection.length >= 3) {
        probeTimeline.currentLayer = savedState.selection[0];
        probeTimeline.setSelectedFrames(savedState.selection[1], savedState.selection[2]);
    } else {
        // Animate cannot clear a selection through setSelectedFrames; select the saved playhead frame.
        probeTimeline.setSelectedFrames(savedState.frame, savedState.frame + 1);
    }
}

/**
 * Samples supported Motion spans into per-frame matrices for the baked path.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param spanTimeline Timeline of the scope being sampled (main or a Library item).
 * @param scope Library item name, or an empty string for the main timeline.
 * @param from First frame to sample; hoist origins may need frames before the exported range.
 * @param to Last frame to sample.
 * @param rangeFrom First exported frame of this scope, used for curve and transform ranges.
 */
function sampleMotionSpans(state, spanTimeline, scope, from, to, rangeFrom) {
    var bakeResults = state.bakeResults, doc = state.doc, motionAlphaCurveFrames = state.motionAlphaCurveFrames,
        motionAlphaCurves = state.motionAlphaCurves, motionAlphas = state.motionAlphas,
        motionCurveFrameKeys = state.motionCurveFrameKeys, motionMatrices = state.motionMatrices,
        motionSpanDisabled = state.motionSpanDisabled, motionSpanEnds = state.motionSpanEnds,
        motionSpanStarts = state.motionSpanStarts, motionTransformData = state.motionTransformData,
        motionTransformFrames = state.motionTransformFrames;
    var probeState = saveTimelineProbe(spanTimeline);
    try {
        for (var layerIndex = 0; layerIndex < spanTimeline.layers.length; layerIndex++) {
            var layerInfo = spanTimeline.layers[layerIndex];
            // A range starting inside a span must still sample it: begin at the span's own start.
            var firstFrame = layerInfo.frames[from];
            var scanStart = firstFrame && Number(firstFrame.startFrame) < from ? Number(firstFrame.startFrame) : from;
            if (!isFinite(scanStart) || scanStart < 0) scanStart = from;
            for (var frameIndex = scanStart; frameIndex <= to; frameIndex++) {
                var spanFrame = layerInfo.frames[frameIndex];
                if (!spanFrame || spanFrame.tweenType !== "motion object" ||
                    spanFrame.startFrame !== frameIndex) continue;
                var length = Number(spanFrame.duration);
                if (!isFinite(length) || length <= 0 || Math.floor(length) !== length) continue;
                // A Motion object's span includes its terminal keyframe at start + duration.
                var endFrame = Math.min(frameIndex + length + 1, layerInfo.frames.length);
                spanTimeline.currentLayer = layerIndex;
                spanTimeline.currentFrame = frameIndex;
                var xml;
                try {
                    spanTimeline.setSelectedFrames(frameIndex, frameIndex + 1);
                    xml = String(spanFrame.getMotionObjectXML());
                } catch (xmlError) {
                    for (var failed = frameIndex; failed < endFrame; failed++) {
                        bakeResults[bakeKey(scope, layerIndex, failed)] = "motion-read-failed";
                    }
                    continue;
                }
                // Adjacent spans share the earlier span's terminal keyframe; two rows would cover
                // that frame twice, so keep the layer on the flattened bake (still sampled) and
                // write no transform curve for either span.
                var layerSpanKey = "$" + scope + "|" + layerIndex;
                var transformAllowed = !motionSpanDisabled[layerSpanKey];
                if (motionSpanEnds[layerSpanKey] !== undefined && frameIndex <= motionSpanEnds[layerSpanKey]) {
                    // A frame at the previous span's end is its terminal keyframe, already sampled:
                    // Animate lets that record cover the frames it holds, so a longer duration is a
                    // hold, not a second span. A genuine second span has its own terminal keyframe at
                    // frameIndex + length (a wire shape Animate does not author).
                    // A genuine second span has a motion-object frame at its own end whose keyframe
                    // starts there (a real Animate terminal) or at the span start (the VM's wire
                    // model, which shares the start record across the span).
                    var nextKey = layerInfo.frames[frameIndex + length];
                    var nextStart = nextKey ? Number(nextKey.startFrame) : -1;
                    var adjacent = !!nextKey && nextKey.tweenType === "motion object" &&
                        (nextStart === frameIndex + length || nextStart === frameIndex);
                    if (!adjacent) continue;
                    var previousSpanStart = motionSpanStarts[layerSpanKey];
                    delete motionTransformData[bakeKey(scope, layerIndex, previousSpanStart)];
                    for (var clearFrame = previousSpanStart; clearFrame <= motionSpanEnds[layerSpanKey];
                        clearFrame++) {
                        delete motionTransformFrames[bakeKey(scope, layerIndex, clearFrame)];
                        delete motionCurveFrameKeys[bakeKey(scope, layerIndex, clearFrame)];
                    }
                    motionSpanDisabled[layerSpanKey] = true;
                    transformAllowed = false;
                }
                motionSpanEnds[layerSpanKey] = frameIndex + length;
                motionSpanStarts[layerSpanKey] = frameIndex;
                var startElement = spanFrame.elements && spanFrame.elements.length === 1 &&
                    symbolElement(spanFrame.elements[0]) ? spanFrame.elements[0] : null;
                var alphaSupported = !!startElement && startElement.colorMode === "alpha";
                if (!motionChannelsSupported(xml, alphaSupported)) {
                    // The read confirmed unsupported channels. Mark only this span's own frames so a
                    // hoisted-origin range row can report motion-not-supported instead of
                    // phase-uncertain; another Motion span's frames keep their own reason.
                    for (var unsupportedFrame = frameIndex; unsupportedFrame < endFrame; unsupportedFrame++) {
                        bakeResults[bakeKey(scope, layerIndex, unsupportedFrame)] = "motion-not-supported";
                    }
                    continue;
                }
                // The DOM alpha reads do not interpolate on a Motion frame, so evaluate the
                // Alpha_Amount curve from the XML at each sampled frame.
                var alphaKeys = alphaSupported ? motionChannelKeyframes(xml, "Alpha_Amount") : null;
                var motionUnits = Number((xml.match(/TimeScale="([0-9]+)"/) || [])[1] || 24000) /
                    (doc.frameRate || 24);
                var alphaUnits = alphaKeys ? motionUnits : 0;
                var constantAlpha = startElement ? clampPercent(startElement.colorAlphaPercent) : 100;
                var matrices = [], alphas = [], poses = [], sampled = true;
                for (var sample = frameIndex; sample < endFrame; sample++) {
                    spanTimeline.currentFrame = sample;
                    var sampleFrame = layerInfo.frames[sample];
                    var element = sampleFrame && sampleFrame.elements && sampleFrame.elements.length === 1 &&
                        sampleFrame.elements[0];
                    if (!element || !symbolElement(element)) {
                        sampled = false;
                        break;
                    }
                    var matrix = motionElementMatrix(element);
                    if (!matrix) {
                        sampled = false;
                        break;
                    }
                    matrices.push(matrix);
                    alphas.push(alphaSupported ?
                        clampPercent(alphaKeys ? motionChannelValue(alphaKeys,
                            (sample - frameIndex) * alphaUnits) : constantAlpha) : 100);
                    poses.push({ x: Number(element.x), y: Number(element.y),
                        rotation: Number(element.rotation),
                        scaleX: element.scaleX === undefined ? 1 : Number(element.scaleX),
                        scaleY: element.scaleY === undefined ? 1 : Number(element.scaleY) });
                }
                if (!sampled) continue;
                var alphaCurve = alphaSupported && alphaKeys ?
                    motionAlphaCurveFromKeys(alphaKeys, frameIndex, alphaUnits, rangeFrom, to) : null;
                for (var sampledIndex = 0; sampledIndex < matrices.length; sampledIndex++) {
                    var key = bakeKey(scope, layerIndex, frameIndex + sampledIndex);
                    motionMatrices[key] = matrices[sampledIndex];
                    // Only an alpha-supported span may override the element's own color effect; an
                    // unsupported tint/advanced/brightness must still reach the color-effect diagnostic.
                    if (alphaSupported) motionAlphas[key] = alphas[sampledIndex];
                    bakeResults[key] = "motion";
                }
                if (alphaCurve) {
                    motionAlphaCurves[bakeKey(scope, layerIndex, frameIndex)] = alphaCurve;
                    for (var curveFrame = frameIndex; curveFrame < endFrame; curveFrame++) {
                        motionAlphaCurveFrames[bakeKey(scope, layerIndex, curveFrame)] = frameIndex;
                    }
                }
                // A span whose alpha animates stays on the flattened path, where its alpha curve
                // rides the layer opacity rows; only a constant-alpha span can become an instance
                // row with p/r/s curves.
                if (transformAllowed && startElement && !(alphaKeys && motionChannelAnimates(alphaKeys))) {
                    var transform = motionTransformFromSpan(state, xml, startElement, poses, frameIndex,
                        frameIndex + length, motionUnits, rangeFrom, to);
                    if (transform) {
                        // Only an alpha-supported span may turn the instance row's color mode into
                        // "alpha"; a tint/advanced/brightness element must keep its own mode so the
                        // row is rejected and the flatten path reports color-effect.
                        if (alphaSupported) transform.alpha = alphas[0];
                        motionTransformData[bakeKey(scope, layerIndex, frameIndex)] = transform;
                        for (var transformFrame = frameIndex; transformFrame <= frameIndex + length;
                            transformFrame++) {
                            motionTransformFrames[bakeKey(scope, layerIndex, transformFrame)] = frameIndex;
                            if (transform.curves.p && transform.curves.r && transform.curves.s) {
                                motionCurveFrameKeys[bakeKey(scope, layerIndex, transformFrame)] = true;
                            }
                        }
                    }
                }
            }
        }
    } finally {
        restoreTimelineProbe(spanTimeline, probeState);
    }
}
