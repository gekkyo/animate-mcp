// @requires lottie/symbol, lottie/motion, lottie/scope, lottie/diagnostics, lottie/movie-script
/**
 * Escapes a Library item name for the wire.
 * @param value Text to encode.
 * @returns encodeURIComponent-encoded text.
 */
function wireName(value) {
    return encodeURIComponent(String(value));
}

/**
 * Returns the inner frames a MovieClip's runtime playback reaches over one run of elapsed frames.
 * The run is simulated once; stepping frame by frame would re-walk the prefix each time.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Animate Library item.
 * @param elapsed First elapsed frame of the run.
 * @param count Number of consecutive elapsed frames to return.
 * @param scriptPlans Frame-script playback plans to reuse.
 * @returns Playback frame per elapsed frame and a diagnostic kind, or simple-loop fallback frames.
 */
function moviePlayheadRun(state, item, elapsed, count, scriptPlans) {
    var length = (item.timeline && item.timeline.frameCount) || 1;
    var playback = movieScriptFrames(item.timeline, elapsed, count, "$" + item.name, scriptPlans, state.isCanvas);
    if (!playback.kind) return playback;
    var frames = [];
    for (var offset = 0; offset < count; offset++) frames.push((elapsed + offset) % length);
    return { frames: frames, kind: playback.kind };
}

/**
 * Writes one instance row and remembers its sibling slot for later frames.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Animate symbol instance.
 * @param scopeKey Scope wire key (empty for the stage, else the item name).
 * @param layerIndex Zero-based scope layer index.
 * @param elementIndex Zero-based element index on that layer.
 * @param slot Sibling slot (stacking index) the instance occupies on its visible frames.
 * @param elapsed Frames between the instance's playback start and its visible-range start.
 * @param visibleStart First visible scope-local frame, inclusive.
 * @param visibleEnd Last visible scope-local frame, exclusive.
 * @param layerName Output layer name for diagnostics.
 * @returns Instance record, or null when the row cannot be written.
 */
function registerInstance(state, instance, scopeKey, layerIndex, elementIndex, slot, elapsed, visibleStart, visibleEnd,
    layerName) {
    var emittedInstances = state.emittedInstances, movieScriptPlans = state.movieScriptPlans,
        output = state.output, classicAlphas = state.classicAlphas;
    var item = instance.libraryItem;
    var key = scopeKey + "|" + layerIndex + "|" + elementIndex + "|" + visibleStart;
    var existing = emittedInstances[key];
    if (existing) {
        // A run's stacking index must hold on every visible frame; otherwise bake the layer.
        if (existing.slot !== slot) {
            throw { exportKind: "nested-slot", layer: layerIndex, detail: "slot-drift" };
        }
        return existing;
    }
    var playback = instancePlayback(instance, item);
    if (!playback || !instanceMatrixOk(instance.matrix)) return null;
    if (!useSymbol(state, item)) return null;
    var alpha = instanceAlpha(instance);
    if (alpha === null) return null;
    var name = String(instance.name || item.name);
    var matrix = instance.matrix;
    // The exported animation starts at the range start, so the row carries the playback position
    // reached by then; the converter remaps elapsed parent frames from there.
    var firstFrame, playheads = null;
    if (playback.playback === "movieclip") {
        // Runtime playback: simple looping until a stop() holds, as the frame-script plan says.
        // One incremental simulation supplies every displayed position in the run.
        var scriptRun = moviePlayheadRun(state, item, elapsed, visibleEnd - visibleStart, movieScriptPlans);
        playheads = scriptRun.frames;
        if (scriptRun.kind) diag(state, fromFor(state, scopeKey) + visibleStart, layerName, scriptRun.kind);
        firstFrame = playheads[0];
    } else {
        // Graphic playheads have one source: symbolFrame, shared with the flattened shape path.
        var resolvedFrame = symbolFrame(state, instance, elapsed, item, item.timeline, movieScriptPlans);
        if (!resolvedFrame) return null;
        firstFrame = resolvedFrame.frame;
    }
    // Field order is defined by server/src/tools/lottie/protocol.ts.
    output.push("I|" + slot + "|" + wireName(item.name) + "|" + wireName(name) + "|" + playback.playback + "|" +
        firstFrame + "|" + visibleStart + "|" + visibleEnd + "|" + matrix.a + "|" + matrix.b + "|" +
        matrix.c + "|" + matrix.d + "|" + matrix.tx + "|" + matrix.ty + "|" + alpha +
        (playheads ? "|" + playheads.join(",") : ""));
    if (playback.playback === "movieclip") {
        var alphaLayer = layerFor(state, scopeKey, layerIndex), rangeStart = fromFor(state, scopeKey);
        var alphaValues = [], alphaVaries = false;
        for (var alphaOffset = 0; alphaOffset < visibleEnd - visibleStart; alphaOffset++) {
            var alphaFrame = rangeStart + visibleStart + alphaOffset;
            var convertedAlpha = classicAlphas[bakeKey(scopeKey, layerIndex, alphaFrame)];
            var alphaElements = alphaLayer.frames[alphaFrame] && alphaLayer.frames[alphaFrame].elements;
            var frameAlpha = convertedAlpha !== undefined
                ? convertedAlpha : instanceAlpha(alphaElements && alphaElements[0]);
            if (frameAlpha === null) frameAlpha = alpha;
            alphaValues.push(frameAlpha);
            if (frameAlpha !== alpha) alphaVaries = true;
        }
        // A row carries one alpha, so a Classic fade or a later static alpha key needs one hold
        // key per visible frame; the O row carries the scope's absolute frame like a flattened one.
        if (alphaVaries) {
            for (var alphaValueIndex = 0; alphaValueIndex < alphaValues.length; alphaValueIndex++) {
                output.push("O|" + (rangeStart + visibleStart + alphaValueIndex) + "|" + slot + "|" +
                    alphaValues[alphaValueIndex]);
            }
        }
    }
    // A swapped layer item starts its own run with its own visible range; the two runs never share
    // a frame, so both keep the layer's stacking index. Giving the second run a free index instead
    // would land it on another layer's contour slot, which the converter refuses.
    emittedInstances[key] = { slot: slot };
    return emittedInstances[key];
}

/**
 * Appends one Motion span's pivot and p/r/s curve rows.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param scopeKey Scope wire key.
 * @param spanStart First span frame (absolute in the scope).
 * @param slot Sibling slot of the instance row.
 * @param data Transform data from motionTransformFromSpan.
 */
function emitMotionTransformRows(state, scopeKey, spanStart, slot, data) {
    var output = state.output;
    output.push("T|" + data.start + "|" + slot + "|" + data.anchor.x + "|" + data.anchor.y);
    var properties = ["p", "r", "s"];
    for (var propertyIndex = 0; propertyIndex < properties.length; propertyIndex++) {
        var property = properties[propertyIndex];
        var keys = data.curves[property] || data.bakes[property], parts = [];
        for (var keyIndex = 0; keyIndex < keys.length; keyIndex++) {
            var key = keys[keyIndex];
            parts.push([key.frame, key.x, key.y, key.hold ? 1 : 0,
                key.hold ? 0 : key.nextDelta, key.hold ? key.x : key.nextX, key.hold ? key.y : key.nextY,
                key.hold ? 0 : key.previousDelta, key.hold ? key.x : key.previousX,
                key.hold ? key.y : key.previousY].join(","));
        }
        output.push("M|" + data.start + "|" + data.end + "|" + slot + "|" + property + "|" +
            parts.join(";"));
    }
}

/**
 * Registers one Motion span as an instance row and writes its transform rows.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param element Span-start Animate symbol instance.
 * @param layer Layer that holds the instance.
 * @param frameIndex Current zero-based scope frame.
 * @param spanStart First span frame.
 * @param scopeKey Scope wire key.
 * @param layerIndex Zero-based scope layer index.
 * @param elementIndex Zero-based element index.
 * @param slot Sibling slot the instance occupies.
 * @param layerName Output layer name for diagnostics.
 * @returns Instance record, or null when the span stays flattened.
 */
function motionInstanceRow(state, element, layer, frameIndex, spanStart, scopeKey, layerIndex, elementIndex, slot,
    layerName) {
    var motionMatrices = state.motionMatrices, motionTransformData = state.motionTransformData,
        motionTransformEmitted = state.motionTransformEmitted;
    var data = motionTransformData[bakeKey(scopeKey, layerIndex, spanStart)];
    if (!data) return null;
    // The span frames stay identical between retries, so decide eligibility once per span instead
    // of rescanning it for every frame (the retry loops call this once per exported frame).
    if (data.instanceEligible === undefined) {
        data.instanceEligible = true;
        for (var probe = spanStart; probe <= data.end; probe++) {
            var probeFrame = layer.frames[probe];
            var probeElements = probeFrame && probeFrame.elements;
            if (!probeElements || probeElements.length !== 1 || !symbolElement(probeElements[0]) ||
                !sameMotionInstance(element, probeElements[0])) {
                data.instanceEligible = false;
                break;
            }
        }
    }
    if (!data.instanceEligible) return null;
    var matrix = motionMatrices[bakeKey(scopeKey, layerIndex, spanStart)];
    if (!matrix) return null;
    var motionElement = instanceWithMatrix(element, matrix, data.alpha);
    if (!instanceRowEligible(state, motionElement, scopeKey === "")) return null;
    var item = element.libraryItem;
    var movieClip = instanceBehavior(element) === SYMBOL_MOVIE_CLIP;
    var origin = instanceOrigin(state, layer, layerIndex, spanStart, item.name, movieClip);
    var info = registerInstance(state, motionElement, scopeKey, layerIndex, elementIndex, slot, spanStart - origin,
        spanStart - fromFor(state, scopeKey), data.end - fromFor(state, scopeKey) + 1, layerName);
    var emittedKey = bakeKey(scopeKey, layerIndex, spanStart) + "|" + slot;
    if (info && !motionTransformEmitted[emittedKey]) {
        motionTransformEmitted[emittedKey] = true;
        emitMotionTransformRows(state, scopeKey, spanStart, slot, data);
    }
    return info;
}

/**
 * Appends the scope's E and G rows once its frames are read.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param scopeKey Scope wire key.
 * @param slots Sibling slots recorded during the scope's extraction.
 */
function emitScopeSpans(state, scopeKey, slots) {
    var output = state.output, scopeCurveDisabled = state.scopeCurveDisabled,
        scopeCurveSlots = state.scopeCurveSlots, scopeCurves = state.scopeCurves, scopeEase = state.scopeEase,
        scopeGroups = state.scopeGroups, scopeOpacityRows = state.scopeOpacityRows;
    var mapKey = scopeMapKey(scopeKey);
    var curveMap = scopeCurves[mapKey] || {};
    var curveDisabled = scopeCurveDisabled[mapKey] || {};
    var emittedCurves = [];
    for (var curveStateKey in curveMap) {
        if (curveDisabled[curveStateKey]) continue;
        var curveKeys = curveMap[curveStateKey];
        var curveSlotMap = (scopeCurveSlots[mapKey] || {})[curveStateKey] || {};
        var keyParts = [];
        for (var curveKeyIndex = 0; curveKeyIndex < curveKeys.length; curveKeyIndex++) {
            var curveKeyValue = curveKeys[curveKeyIndex];
            keyParts.push([curveKeyValue.frame, curveKeyValue.value, curveKeyValue.nextDelta,
                curveKeyValue.nextValue, curveKeyValue.previousDelta, curveKeyValue.previousValue].join(","));
        }
        var curveText = keyParts.join(";"), curveStart = curveKeys[0].frame;
        var curveEnd = curveKeys[curveKeys.length - 1].frame;
        var curveLayer = Number(curveStateKey.slice(1).split("|")[0]);
        for (var curveSlot in curveSlotMap) {
            output.push("C|" + curveStart + "|" + curveEnd + "|" + curveSlot.slice(1) + "|" + curveText);
        }
        emittedCurves.push({ layer: curveLayer, start: curveStart, end: curveEnd });
    }
    var opacityRows = scopeOpacityRows[mapKey] || [];
    for (var opacityIndex = 0; opacityIndex < opacityRows.length; opacityIndex++) {
        var opacityRow = opacityRows[opacityIndex], covered = false;
        for (var coveredIndex = 0; coveredIndex < emittedCurves.length; coveredIndex++) {
            var coveredCurve = emittedCurves[coveredIndex];
            if (coveredCurve.layer === opacityRow.layer && opacityRow.frame >= coveredCurve.start &&
                opacityRow.frame <= coveredCurve.end) {
                covered = true;
                break;
            }
        }
        if (!covered) {
            output.push("O|" + opacityRow.frame + "|" + opacityRow.slot + "|" +
                Math.round(opacityRow.alpha * 1000) / 1000);
        }
    }
    var easeSpans = scopeEase[scopeMapKey(scopeKey)] || [];
    for (var easeIndex = 0; easeIndex < easeSpans.length; easeIndex++) {
        var span = easeSpans[easeIndex], slot = slots[bakeKey(scopeKey, span.layer, span.start)];
        if (slot === undefined) continue;
        var stable = true;
        for (var sample = span.start + 1; sample <= span.end; sample++) {
            if (slots[bakeKey(scopeKey, span.layer, sample)] !== slot) stable = false;
        }
        if (stable) output.push("E|" + span.start + "|" + span.end + "|" + slot + "|" + span.ease);
    }
    var groupSpans = scopeGroups[scopeMapKey(scopeKey)] || [];
    for (var groupIndex = 0; groupIndex < groupSpans.length; groupIndex++) {
        // commitGroupSpans recorded this slot at readFrame and extraction did not cancel the group.
        var group = groupSpans[groupIndex], groupSlot = slots[bakeKey(scopeKey, group.layer, group.readFrame)];
        // A degenerate span (start == end) is a hold key: first and last carry the same pose.
        var a = group.first, b = group.last;
        // The trailing item lets the converter attach a span to the run of that item only (an
        // end-keyframe item swap starts a second run in the same slot).
        output.push("G|" + group.start + "|" + group.end + "|" + groupSlot + "|" + group.ease + "|" +
            [group.anchorX, group.anchorY, a.worldX, a.worldY, a.rotation, a.sx, a.sy,
                b.worldX, b.worldY, b.rotation, b.sx, b.sy].join("|") + "|" + wireName(group.item));
    }
}
