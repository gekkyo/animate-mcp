// @requires lottie/contours, lottie/tween-group, lottie/movie-script, lottie/motion-scan
var SYMBOL_GRAPHIC = "graphic", SYMBOL_MOVIE_CLIP = "movie clip";

/**
 * Checks whether an instance is one this exporter can place as a nested-wire symbol.
 * @param instance Animate symbol instance.
 * @returns True for a Graphic whose item has a short timeline.
 */
function symbolElement(instance) {
    return !!instance && instance.elementType === "instance" && instance.instanceType === "symbol";
}

/**
 * Tells whether a Library item can be a wire symbol definition.
 * @param item Animate Library item.
 * @returns True when the item has a timeline of at least one frame (any length).
 */
function symbolEligible(item) {
    var symbolTimeline = item && item.timeline;
    return !!symbolTimeline && symbolTimeline.frameCount >= 1;
}

/**
 * Maps an instance's playback to the wire token.
 * @param instance Animate symbol instance.
 * @param item Animate Library item.
 * @returns Playback token and first frame, or null for unsupported playback.
 */
function instancePlayback(instance, item) {
    var symbolType = instanceBehavior(instance);
    // A MovieClip follows runtime playback; its row carries the simulated playhead per frame.
    if (symbolType === SYMBOL_MOVIE_CLIP) return { playback: "movieclip", firstFrame: 0 };
    if (symbolType !== SYMBOL_GRAPHIC) return null;
    var loop = String(instance.loop || "loop");
    var first = Number(instance.firstFrame);
    if (!isFinite(first) || first < 0 || Math.floor(first) !== first) return null;
    var playback = loop === "loop" ? "loop" : loop === "play once" ? "once" :
        loop === "single frame" ? "single" : null;
    return playback ? { playback: playback, firstFrame: first } : null;
}

/**
 * Checks that the converter can decompose an instance matrix into a layer transform.
 * @param matrix Animate element matrix, possibly null.
 * @returns True for a finite, non-degenerate, shear-free matrix.
 */
function instanceMatrixOk(matrix) {
    if (!matrix) return false;
    var values = [matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty];
    for (var valueIndex = 0; valueIndex < values.length; valueIndex++) {
        if (!isFinite(values[valueIndex])) return false;
    }
    var determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    if (Math.abs(determinant) <= 0.0001) return false;
    // The shear measure is the correlation of the two axis vectors, relative to their lengths
    // (|a*c+b*d| / (sx*sy)). Animate rounds matrix members to ~4 decimals, so a rotated, uniformly
    // scaled instance showed this ratio up to ~6e-5/1.3^2 (~4e-5); 1e-4 is the same bound
    // groupTransform uses, while a real 1-degree shear stays around 0.017.
    var scaleX = Math.sqrt(matrix.a * matrix.a + matrix.b * matrix.b);
    var scaleY = Math.abs(determinant) / scaleX;
    return Math.abs(matrix.a * matrix.c + matrix.b * matrix.d) <= 0.0001 * scaleX * scaleY;
}

/**
 * Compares two instance rows so one static pose can become one instance row.
 * @param left First Animate symbol instance.
 * @param right Second Animate symbol instance.
 * @returns True when both place the same item with the same transform and playback.
 */
function sameInstance(left, right) {
    if (!left.libraryItem || !right.libraryItem || left.libraryItem.name !== right.libraryItem.name) return false;
    // One run carries one playback token, so a behavior write on a keyframe starts a new run.
    if (String(instanceBehavior(left)) !== String(instanceBehavior(right))) return false;
    // A row carries one layer alpha, so a color-effect change starts a new run.
    if (instanceAlpha(left) !== instanceAlpha(right)) return false;
    // Animate returns undefined for a MovieClip's firstFrame and loop (live-probed), and NaN !== NaN
    // would split every run, so they are not compared; its playback is its own timeline instead.
    var symbolType = instanceBehavior(left);
    if (symbolType !== SYMBOL_MOVIE_CLIP) {
        if (String(left.loop) !== String(right.loop)) return false;
        if (Number(left.firstFrame) !== Number(right.firstFrame)) return false;
    }
    return sameHoistMatrix(left.matrix, right.matrix);
}

/**
 * Tells whether two composed clip matrices are the same pose.
 * @param left First matrix.
 * @param right Second matrix.
 * @returns True when every component matches.
 */
function sameHoistMatrix(left, right) {
    if (!left || !right) return false;
    var names = ["a", "b", "c", "d", "tx", "ty"];
    for (var nameIndex = 0; nameIndex < names.length; nameIndex++) {
        if (Math.abs(Number(left[names[nameIndex]]) - Number(right[names[nameIndex]])) > 0.000001) return false;
    }
    return true;
}

/**
 * Finds the frame a run's playhead counts from.
 * ADR 0008: a MovieClip counts from the first frame of its continuous appearance, which can lie
 * before the exported range; a keyframe that only moves it does not restart it, and a keyframe
 * that changes the item or its behavior continues the same playhead (live probe: a Graphic
 * prefix followed by a MovieClip at a tween keyframe keeps counting from the appearance, and a
 * per-instance behavior write is ignored by the published movie). A Graphic restarts at the
 * keyframe that holds the run. Results are cached per extraction attempt: the walk otherwise
 * runs again for every output frame of one appearance.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param layer Layer that holds the instance.
 * @param layerIndex Zero-based scope layer index (cache key).
 * @param frameIndex Zero-based scope frame the run starts on.
 * @param itemName Library item name the appearance must keep.
 * @param movieClip Whether the run plays as a MovieClip.
 * @returns Zero-based origin frame.
 */
function instanceOrigin(state, layer, layerIndex, frameIndex, itemName, movieClip) {
    var instanceOrigins = state.instanceOrigins;
    var key = (movieClip ? "m" : "g") + ":" + layerIndex + ":" + frameIndex;
    if (instanceOrigins[key] !== undefined) return instanceOrigins[key];
    var origin;
    if (!movieClip) {
        origin = Number(layer.frames[frameIndex].startFrame || 0);
    } else {
        origin = frameIndex;
        while (origin > 0) {
            var frame = layer.frames[origin - 1];
            var element = frame && frame.elements && frame.elements.length === 1 && frame.elements[0];
            // A blank frame, a raw shape, a second element or another item ends the appearance;
            // a behavior write on the same item continues it (live probe: the published movie
            // keeps counting from the appearance start through the behavior switch).
            if (!element || !symbolElement(element) || !element.libraryItem ||
                element.libraryItem.name !== itemName) break;
            origin--;
        }
    }
    instanceOrigins[key] = origin;
    return origin;
}

/**
 * Reads the contiguous frames around one slot where the same instance holds.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Instance on the current frame.
 * @param layer Scope layer that holds it.
 * @param layerIndex Zero-based scope layer index (origin cache key).
 * @param frameIndex Current zero-based scope frame.
 * @param from First exported scope frame.
 * @param to Last exported scope frame.
 * @param allowMovieClip Whether the scope may write a MovieClip row.
 * @param scopeKey Scope wire key.
 * @returns The run's instance, frame ends and playback origin, or null when the layer stays baked.
 */
function instanceRun(state, instance, layer, layerIndex, frameIndex, from, to, allowMovieClip, scopeKey) {
    var motionTransformFrames = state.motionTransformFrames, groupStarts = state.groupStarts,
        groupSuppress = state.groupSuppress;
    /**
     * Tells whether another row (a committed group run) already reads this frame's slot.
     * @param index Zero-based scope frame.
     * @returns True when the frame belongs to a grouped run.
     */
    function groupFrame(index) {
        var key = bakeKey(scopeKey, layerIndex, index);
        return !!(groupStarts[key] || groupSuppress[key]);
    }
    var itemName = instance.libraryItem ? instance.libraryItem.name : "";
    var symbolType = instanceBehavior(instance);
    var movieClip = symbolType === SYMBOL_MOVIE_CLIP;
    // Every frame the layer renders must hold one eligible instance. A tweened frame, a raw shape,
    // an ineligible symbol or a second element writes its own contour slot on that frame, so an
    // instance row would share a slot with a contour and the converter would refuse the export.
    // Blank frames only bound the run; the layer reserves their slot (see extractScope).
    // The frame reads are cached per layer and range (O(n) reads, not O(n) per call); only the
    // group and Motion exemptions, which change during extraction, are re-evaluated per call.
    var probeKey = scopeKey + ":" + layerIndex + ":" + from + ":" + to + ":" + (allowMovieClip ? 1 : 0);
    var blockers = state.instanceProbes[probeKey];
    if (!blockers) {
        blockers = [];
        for (var probe = from; probe <= to; probe++) {
            var probeFrame = layer.frames[probe];
            if (!probeFrame) continue;
            var probeElements = probeFrame.elements;
            if (!probeElements || !probeElements.length) continue;
            var tweened = !!probeFrame.tweenType && probeFrame.tweenType !== "none";
            var plain = probeElements.length === 1 && instanceRowEligible(state, probeElements[0], allowMovieClip);
            if (tweened || !plain) blockers.push({ frame: probe, motionExempt: tweened && plain });
        }
        state.instanceProbes[probeKey] = blockers;
    }
    for (var blockerIndex = 0; blockerIndex < blockers.length; blockerIndex++) {
        var blocker = blockers[blockerIndex];
        // A grouped run owns its frames' slots; a row after an item swap starts past them.
        if (groupFrame(blocker.frame)) continue;
        // A Motion frame with its own instance row is not part of a static run.
        if (blocker.motionExempt && motionTransformFrames[bakeKey(scopeKey, layerIndex, blocker.frame)] !== undefined) continue;
        return null;
    }
    /**
     * Reads the slot on one frame when it holds the same item.
     * @param index Zero-based scope frame.
     * @returns The frame's instance, or null when the slot is not a static symbol element.
     */
    function readSlot(index) {
        if (index < from || index > to || groupFrame(index)) return null;
        if (motionTransformFrames[bakeKey(scopeKey, layerIndex, index)] !== undefined) return null;
        var frame = layer.frames[index];
        if (!frame || !frame.elements || frame.elements.length !== 1) return null;
        var element = frame.elements[0];
        if (!symbolElement(element) || !element.libraryItem || element.libraryItem.name !== itemName) return null;
        return element;
    }
    /**
     * Tells whether a frame starts a new keyframe on the layer.
     * @param index Zero-based scope frame.
     * @returns True when the frame record starts at this frame.
     */
    function startsKeyframe(index) {
        var frame = layer.frames[index];
        return !!frame && frame.startFrame === index;
    }
    // A frame inside a run this attempt already read shares that run, so a long run is read once.
    var runsKey = scopeKey + ":" + layerIndex + ":" + from + ":" + to + ":" + (allowMovieClip ? 1 : 0) + ":" + itemName;
    var knownRuns = state.instanceRuns[runsKey] || (state.instanceRuns[runsKey] = []);
    for (var knownIndex = 0; knownIndex < knownRuns.length; knownIndex++) {
        if (frameIndex >= knownRuns[knownIndex].start && frameIndex <= knownRuns[knownIndex].end) {
            return knownRuns[knownIndex];
        }
    }
    var first = readSlot(frameIndex);
    if (!first) return null;
    // Neighbours are compared frame to frame: sameInstance has a tolerance, so it is not transitive,
    // and comparing every frame with the run's first frame let two runs overlap on one slot.
    var start = frameIndex, end = frameIndex, previous, next, startInstance = first, endInstance = first;
    // A Graphic restarts from its firstFrame on a keyframe, so its run stays inside the keyframe
    // that holds the current frame; a MovieClip keeps the item's own playback across keyframes.
    var limit = movieClip ? from : Math.max(from, Number(layer.frames[frameIndex].startFrame || 0));
    while (start > limit) {
        previous = readSlot(start - 1);
        if (!previous || !sameInstance(startInstance, previous)) break;
        startInstance = previous;
        start--;
    }
    while (end < to) {
        next = readSlot(end + 1);
        if (!next || !sameInstance(endInstance, next) || (!movieClip && startsKeyframe(end + 1))) break;
        endInstance = next;
        end++;
    }
    // A moved MovieClip is still the same playing instance, so its playhead counts from the frame
    // where the item first appears without a gap, across the range start (instanceOrigin); a
    // Graphic counts from its keyframe start.
    var origin = instanceOrigin(state, layer, layerIndex, start, itemName, movieClip);
    var run = { instance: first, start: start, end: end, origin: origin };
    knownRuns.push(run);
    return run;
}

/**
 * Copies an element for an instance row, replacing its stale Motion matrix with the sampled pose.
 * @param element Animate symbol instance.
 * @param matrix Sampled element matrix.
 * @param alpha Sampled layer alpha, or undefined to keep the element's own alpha.
 * @returns Element-like record for registerInstance.
 */
function instanceWithMatrix(element, matrix, alpha) {
    return { libraryItem: element.libraryItem, symbolType: element.symbolType, name: element.name,
        firstFrame: element.firstFrame, loop: element.loop, matrix: matrix,
        colorMode: alpha === undefined ? element.colorMode : "alpha",
        colorAlphaPercent: alpha === undefined ? element.colorAlphaPercent : alpha };
}

/**
 * Compares two Motion frames' instances without their stale matrices.
 * @param left First Animate symbol instance.
 * @param right Second Animate symbol instance.
 * @returns True when both place the same item with the same playback and alpha.
 */
function sameMotionInstance(left, right) {
    if (!left.libraryItem || !right.libraryItem || left.libraryItem.name !== right.libraryItem.name) return false;
    if (String(instanceBehavior(left)) !== String(instanceBehavior(right))) return false;
    if (instanceAlpha(left) !== instanceAlpha(right)) return false;
    if (instanceBehavior(left) !== SYMBOL_MOVIE_CLIP) {
        if (String(left.loop) !== String(right.loop)) return false;
        if (Number(left.firstFrame) !== Number(right.firstFrame)) return false;
    }
    return true;
}

/**
 * Resolves the symbol frame shared by tween preflight and extraction.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Animate symbol instance.
 * @param elapsedFrame Frames since the instance exposure began.
 * @param item Animate Library item.
 * @param symbolTimeline Symbol timeline.
 * @param scriptPlans MovieClip frame-script playback plans.
 * @returns Playback frame and diagnostic kind, or null for unsupported playback.
 */
function symbolFrame(state, instance, elapsedFrame, item, symbolTimeline, scriptPlans) {
    var symbolType = instanceBehavior(instance);
    var first = symbolType === SYMBOL_GRAPHIC ? Number(instance.firstFrame) : 0;
    var loop = symbolType === SYMBOL_GRAPHIC ? String(instance.loop || "loop") : "loop";
    var length = symbolTimeline.frameCount || 1;
    if (!isFinite(first) || first < 0 ||
        (loop !== "loop" && loop !== "play once" && loop !== "single frame")) return null;
    // Cap firstFrame at the last symbol frame in every mode (the row and converter paths do too).
    first = Math.min(first, length - 1);
    var frame = loop === "loop"
        ? (first + elapsedFrame) % length
        : loop === "play once"
            ? Math.min(first + elapsedFrame, length - 1)
            : first;
    if (symbolType === SYMBOL_MOVIE_CLIP) {
        var playback = moviePlayhead(state, item, elapsedFrame, scriptPlans);
        if (playback.kind) return { frame: frame, kind: playback.kind };
        frame = playback.frame;
    }
    return { frame: frame, kind: null };
}

/**
 * Returns the inner frame a MovieClip's runtime playback reaches after elapsed frames.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Animate Library item.
 * @param elapsed Frames since the instance appeared in its parent timeline.
 * @param scriptPlans Frame-script playback plans to reuse.
 * @returns Playback frame and diagnostic kind, or the simple-loop fallback frame.
 */
function moviePlayhead(state, item, elapsed, scriptPlans) {
    var isCanvas = state.isCanvas;
    var length = (item.timeline && item.timeline.frameCount) || 1;
    var playback = movieScriptFrame(item.timeline, elapsed, "$" + item.name, scriptPlans, isCanvas);
    return playback.kind ? { frame: elapsed % length, kind: playback.kind } : playback;
}

/**
 * Checks whether a frame is a span the disposable copy converts (Classic or Shape); Motion spans
 * are sampled separately through sampleMotionSpans.
 * @param frame Animate frame.
 * @returns True for Classic and Shape tween frames.
 */
function isBakeableTween(frame) {
    return !!frame && (frame.tweenType === "motion" || frame.tweenType === "shape");
}

/**
 * Checks whether a symbol frame reached during playback contains a tween span.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Animate symbol instance.
 * @param elapsedFrame Frames since the instance exposure began.
 * @param ancestors Active Library item names for cycle protection.
 * @returns True when a reachable inner frame is a tween span; owning items are recorded in tweenItems.
 */
function symbolHasTween(state, instance, elapsedFrame, ancestors) {
    var tweenItems = state.tweenItems, tweenMovieScriptPlans = state.tweenMovieScriptPlans;
    var item = instance.libraryItem;
    if (!item) return false;
    var symbolType = instanceBehavior(instance);
    if ((symbolType !== SYMBOL_GRAPHIC && symbolType !== SYMBOL_MOVIE_CLIP) || !item.timeline ||
        instanceAlpha(instance) === null) return false;
    var matrix = instance.matrix;
    if (!matrix || !isFinite(matrix.a) || !isFinite(matrix.b) || !isFinite(matrix.c) ||
        !isFinite(matrix.d) || !isFinite(matrix.tx) || !isFinite(matrix.ty) ||
        Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) <= 0.0001) return false;
    var itemKey = "$" + item.name;
    for (var ancestorIndex = 0; ancestorIndex < ancestors.length; ancestorIndex++) {
        if (ancestors[ancestorIndex] === itemKey) return false;
    }
    var symbolTimeline = item.timeline;
    var playback = symbolFrame(state, instance, elapsedFrame, item, symbolTimeline, tweenMovieScriptPlans);
    if (!playback) return false;
    var innerFrame = playback.frame;
    var nextAncestors = ancestors.slice(0);
    nextAncestors.push(itemKey);
    var found = false;
    for (var symbolLayer = 0; symbolLayer < symbolTimeline.layers.length; symbolLayer++) {
        var symbolLayerInfo = symbolTimeline.layers[symbolLayer];
        // A mask pair is read as contours, not as a definition; scanItem records an owning item
        // whose mask pair has a convertible Classic span, so the walk does not descend into it.
        if (symbolLayerInfo.layerType === "mask" || symbolLayerInfo.layerType === "masked") continue;
        var frame = symbolLayerInfo.frames[innerFrame];
        var elements = frame ? frame.elements : null;
        if (!elements) continue;
        if (isBakeableTween(frame)) {
            tweenItems[itemKey] = item.name;
            found = true;
        }
        for (var symbolElement = 0; symbolElement < elements.length; symbolElement++) {
            var child = elements[symbolElement];
            // Scan every child (no early return) so each item owning a tween is recorded for baking.
            if ((child.elementType === "instance" || child.instanceType === "symbol") &&
                symbolHasTween(state, child, innerFrame - Number(frame.startFrame || 0), nextAncestors)) found = true;
        }
    }
    return found;
}

/**
 * Detects tween spans that the requested stage frames will read.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param sourceTimeline Main Animate timeline.
 * @param from First zero-based frame.
 * @param to Last zero-based frame.
 * @returns True when an exported stage or symbol frame is a tween.
 */
function hasTweenInRange(state, sourceTimeline, from, to) {
    var found = false;
    for (var stageFrame = from; stageFrame <= to; stageFrame++) {
        for (var stageLayer = 0; stageLayer < sourceTimeline.layers.length; stageLayer++) {
            var layer = sourceTimeline.layers[stageLayer];
            var frame = layer.frames[stageFrame];
            var elements = frame ? frame.elements : null;
            if (!elements) continue;
            if (layer.layerType === "mask") {
                // A mask's Shape span and a Classic or Motion span on a readable single-frame Graphic
                // or MovieClip need the disposable copy (converted frames, or sampled poses); every
                // other mask span stays omitted.
                if (frame.tweenType === "shape" || maskClassicFrame(frame, true) ||
                    maskMotionFrame(frame, true)) found = true;
                continue;
            }
            if (layer.layerType === "masked") {
                // The masked layer's Classic or Motion span on a readable single-frame Graphic is the
                // moving content the mask plan reads; a MovieClip stays omitted.
                if (maskClassicFrame(frame, false) || maskMotionFrame(frame, false)) found = true;
                continue;
            }
            if (isBakeableTween(frame)) found = true;
            for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                var element = elements[elementIndex];
                if ((element.elementType === "instance" || element.instanceType === "symbol") &&
                    symbolHasTween(state, element, stageFrame - Number(frame.startFrame || 0), [])) found = true;
            }
        }
    }
    return found;
}

/**
 * Tells whether a Motion span in an item's subtree still waits for sampling.
 * A scope's span starts are recorded once the sampler read that scope, so a span-start frame
 * without a record means its live poses are not in state.motionMatrices yet. A shared definition
 * is resolved once per scan: the walk would otherwise repeat its whole subtree for every frame and
 * placement that references it.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Animate Library item.
 * @param ancestors Active item names for cycle protection.
 * @param visited Results of the definitions this scan already resolved. It is created per scan, so
 *     a pre-sampling answer never survives into a later pass.
 * @returns True while any reachable item has an unsampled Motion span.
 */
function motionBoundsPending(state, item, ancestors, visited) {
    if (!item) return false;
    var key = "$" + item.name;
    if (visited[key] !== undefined) return visited[key];
    // A definition on the current walk is a cycle; only its outer visit may report it.
    if (ancestors[key]) return false;
    var symbolTimeline = item.timeline;
    if (!symbolTimeline) {
        visited[key] = false;
        return false;
    }
    var nextAncestors = {}, ancestorName;
    for (ancestorName in ancestors) nextAncestors[ancestorName] = true;
    nextAncestors[key] = true;
    var motionSpanStarts = state.motionSpanStarts, bakeResults = state.bakeResults, layers = symbolTimeline.layers;
    var pending = false;
    for (var layerIndex = 0; layerIndex < layers.length && !pending; layerIndex++) {
        var layer = layers[layerIndex];
        if (layer.layerType === "mask" || layer.layerType === "masked") continue;
        var frames = layer.frames || [];
        for (var frameIndex = 0; frameIndex < frames.length; frameIndex++) {
            var frame = frames[frameIndex];
            if (!frame || frame.tweenType !== "motion object" || frame.startFrame !== frameIndex) continue;
            // The sampler records a start only for a span it can read; an unusable duration or a
            // failed XML read never fills motionMatrices, so those frames keep the static bounds.
            var spanLength = Number(frame.duration);
            if (!isFinite(spanLength) || spanLength <= 0 || Math.floor(spanLength) !== spanLength) continue;
            if (bakeResults[bakeKey(item.name, layerIndex, frameIndex)] === "motion-read-failed") continue;
            if (motionSpanStarts["$" + item.name + "|" + layerIndex] === undefined) pending = true;
            break;
        }
        for (var childIndex = 0; childIndex < frames.length && !pending; childIndex++) {
            var childElements = frames[childIndex] && frames[childIndex].elements ? frames[childIndex].elements : [];
            for (var elementIndex = 0; elementIndex < childElements.length && !pending; elementIndex++) {
                var childElement = childElements[elementIndex];
                if (symbolElement(childElement) && childElement.libraryItem &&
                    motionBoundsPending(state, childElement.libraryItem, nextAncestors, visited)) pending = true;
            }
        }
    }
    visited[key] = pending;
    return pending;
}

/**
 * Reads the local content bounds of a symbol definition, including nested placements.
 * A Motion frame's element matrix stays at the span start, so its sampled pose is read instead;
 * the animated content must fit the precomp viewport on every frame, not only the start.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Animate Library item.
 * @param ancestors Active item names for cycle protection.
 * @param finalViewport Whether the result must cover only the content the exporter writes (the
 *     precomp viewport) instead of every pose (the Motion pivot estimate).
 * @returns Bounds in symbol-local coordinates, or null when the item is unusable or, for a pivot
 *     estimate, its Motion spans are not sampled yet.
 */
function symbolBounds(state, item, ancestors, finalViewport) {
    var symbolBoundsCache = state.symbolBoundsCache, motionMatrices = state.motionMatrices;
    var symbolTimeline = item && item.timeline;
    if (!symbolTimeline) return null;
    var key = "$" + item.name;
    // The two questions share one cache object (resetExtractionState replaces it whole) but not
    // one answer: a pivot sees every pose while a viewport covers only the written content.
    var cacheKey = (finalViewport ? "viewport" : "") + key;
    if (symbolBoundsCache[cacheKey] !== undefined) return symbolBoundsCache[cacheKey];
    // A provisional pivot hull would be cached here and later shift the precomp viewport, so a
    // scope whose Motion poses are still unsampled refuses instead (its callers then bake the
    // span). The final viewport has to cover what this pass writes, including the static frames
    // a source-linked document keeps when a Motion frame is omitted.
    var pending = motionBoundsPending(state, item, {}, {});
    if (pending && !finalViewport) return null;
    if (ancestors[key]) return null;
    var nextAncestors = {}, ancestorName;
    for (ancestorName in ancestors) nextAncestors[ancestorName] = true;
    nextAncestors[key] = true;
    var bounds = null;
    /**
     * Extends the current bounds with one point.
     * @param x Horizontal coordinate.
     * @param y Vertical coordinate.
     */
    function includePoint(x, y) {
        if (!isFinite(x) || !isFinite(y)) return;
        if (!bounds) bounds = { minX: x, minY: y, maxX: x, maxY: y };
        else {
            if (x < bounds.minX) bounds.minX = x;
            if (y < bounds.minY) bounds.minY = y;
            if (x > bounds.maxX) bounds.maxX = x;
            if (y > bounds.maxY) bounds.maxY = y;
        }
    }
    var layers = symbolTimeline.layers, layerCount = layers.length, frameCount = symbolTimeline.frameCount;
    for (var layerIndex = 0; layerIndex < layerCount; layerIndex++) {
        var layer = layers[layerIndex];
        var isMaskLayer = layer.layerType === "mask" || layer.layerType === "masked";
        // The pivot fit ignores mask pairs, but the final viewport must cover what the export writes:
        // a symbol holding only a mask pair has no other content to bound it.
        if (isMaskLayer && !finalViewport) continue;
        for (var frameIndex = 0; frameIndex < frameCount; frameIndex++) {
            var frame = layer.frames[frameIndex];
            var sampledMatrix = motionMatrices[bakeKey(item.name, layerIndex, frameIndex)];
            // Extraction omits a Motion frame it has no sampled pose for, so its stale content
            // cannot bound the written output; the pivot path above refuses those items instead.
            if (finalViewport && !sampledMatrix && frame && frame.tweenType === "motion object") continue;
            var elements = frame && frame.elements ? frame.elements : [];
            for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                var element = elements[elementIndex];
                if (symbolElement(element)) {
                    // A Motion span keeps the element matrix at its start pose while the live pose
                    // moves; the sampler recorded that pose per frame (alpha-only spans included).
                    var matrix = sampledMatrix || element.matrix;
                    var childItem = element.libraryItem;
                    var childBounds = childItem ? symbolBounds(state, childItem, nextAncestors, finalViewport) : null;
                    if (!childBounds || !matrix) continue;
                    // Transform the four child corners: an affine placement can rotate the bounds.
                    var corners = [
                        [childBounds.minX, childBounds.minY],
                        [childBounds.maxX, childBounds.minY],
                        [childBounds.maxX, childBounds.maxY],
                        [childBounds.minX, childBounds.maxY]
                    ];
                    for (var cornerIndex = 0; cornerIndex < corners.length; cornerIndex++) {
                        var cornerX = corners[cornerIndex][0], cornerY = corners[cornerIndex][1];
                        includePoint(matrix.a * cornerX + matrix.c * cornerY + matrix.tx,
                            matrix.b * cornerX + matrix.d * cornerY + matrix.ty);
                    }
                } else if (isRawShape(element)) {
                    var rectangle = readRectangle(element.contours ? element : element.shape);
                    if (rectangle.kind || rectangle.skip) continue;
                    var paths = rectangle.paths || [rectangle];
                    for (var pathIndex = 0; pathIndex < paths.length; pathIndex++) {
                        var points = paths[pathIndex].points, stroke = paths[pathIndex].stroke;
                        var margin = stroke ? Number(stroke.thickness) / 2 : 0;
                        if (!isFinite(margin)) margin = 0;
                        for (var pointIndex = 0; pointIndex < points.length; pointIndex++) {
                            // A contour may carry control coordinates after x/y; they bound the curve.
                            for (var coordinate = 0; coordinate + 1 < points[pointIndex].length; coordinate += 2) {
                                includePoint(points[pointIndex][coordinate] - margin,
                                    points[pointIndex][coordinate + 1] - margin);
                                includePoint(points[pointIndex][coordinate] + margin,
                                    points[pointIndex][coordinate + 1] + margin);
                            }
                        }
                    }
                }
            }
        }
    }
    symbolBoundsCache[cacheKey] = bounds;
    return bounds;
}

/**
 * Computes the non-negative viewport shift that moves a symbol's content into a precomp viewport.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Animate Library item.
 * @returns Viewport offset in symbol-local coordinates.
 */
function symbolViewportOffset(state, item) {
    var bounds = symbolBounds(state, item, {}, true);
    if (!bounds) return { x: 0, y: 0 };
    // Keep one pixel of margin so anti-aliased edges at zero are not clipped.
    return { x: bounds.minX < 0 ? -bounds.minX + 1 : 0, y: bounds.minY < 0 ? -bounds.minY + 1 : 0 };
}

/**
 * Tells whether one element is the single-frame symbol instance a mask layer reads.
 * The mask contour set is the symbol's one local raw shape (it may hold several
 * contours), so a multi-frame Graphic or MovieClip has no single static definition to place. A MovieClip is accepted only on the mask side (`allowMovieClip`), whose
 * one-frame published window matches its Graphic twin (probe
 * verification-runs/mask-movieclip-instance-probe-rerun3-20261129T231310Z/), and only when it is
 * visible, unfiltered and has the normal blend mode; masked content keeps the Graphic rule. Both
 * scopes accept the instance on the mask side. A
 * single-frame symbol shows that frame in every playback mode, so its
 * `loop`/`firstFrame` metadata is not read; a missing value must not reject the mask.
 * Lives here because the predicate reuses the symbol helpers, while lottie/mask.jsfl depends on
 * this file.
 * @param element Animate element.
 * @param allowMovieClip Whether a one-frame MovieClip is accepted (mask side, either scope).
 * @returns The element when supported, else null.
 */
function maskInstanceEligible(element, allowMovieClip) {
    if (!symbolElement(element)) return null;
    var behavior = instanceBehavior(element);
    if (behavior !== SYMBOL_GRAPHIC && !(allowMovieClip && behavior === SYMBOL_MOVIE_CLIP)) return null;
    // A MovieClip mask's published window was probed only for a plain visible, unfiltered clip with
    // the normal blend mode; an effect or hidden instance changes that window, so omit the pair.
    if (behavior === SYMBOL_MOVIE_CLIP && movieClipMaskHidden(element)) return null;
    var item = element.libraryItem;
    var frameCount = item && item.timeline ? Number(item.timeline.frameCount) : NaN;
    return isFinite(frameCount) && frameCount === 1 ? element : null;
}

/**
 * Tells whether a MovieClip instance carries a state the one-frame mask slice cannot reproduce.
 * Only filters, a hidden instance or a non-normal blend mode do; alpha and color effects stay
 * ignored exactly as for a Graphic instance.
 * @param element Animate element.
 * @returns True when the mask pair must be omitted.
 */
function movieClipMaskHidden(element) {
    var filters = element.filters;
    if (filters && typeof filters.length === "number" && filters.length > 0) return true;
    if (element.visible === false) return true;
    var blendMode = element.blendMode;
    return blendMode !== undefined && blendMode !== null && String(blendMode) !== "normal";
}

/**
 * Reads the instance a mask-layer frame holds when it is one supported symbol instance.
 * @param frame Frame record.
 * @param allowMovieClip Whether the mask layer accepts a one-frame MovieClip.
 * @returns The instance element, or null when the frame holds another element count or kind.
 */
function maskInstanceFrame(frame, allowMovieClip) {
    var elements = frame && frame.elements;
    if (!elements || elements.length !== 1) return null;
    return maskInstanceEligible(elements[0], allowMovieClip);
}

/**
 * Prefixes one mask-pair layer's converted-span records for a plain-object map.
 * The key carries the scope: the stage and every Library item reuse layer indexes, and a Library
 * item named like a number would collide with a bare layer index.
 * @param scope Library item name, or an empty string for the main timeline.
 * @param layerIndex Zero-based mask or masked layer index.
 * @returns Map key for that layer's converted spans.
 */
function maskSpanKey(scope, layerIndex) {
    return scopeMapKey(scope) + "|" + layerIndex;
}

/**
 * Tells whether one mask-pair frame starts a Classic span the export converts.
 * Only a readable single-frame Graphic (or, on the mask layer, MovieClip) instance qualifies; a
 * Shape span stays stage-only.
 * @param frame Layer frame record.
 * @param isMaskLayer Whether the layer is the mask layer of its pair.
 * @returns True when the frame starts a convertible Classic mask span.
 */
function maskClassicFrame(frame, isMaskLayer) {
    return !!frame && frame.tweenType === "motion" && !!maskInstanceFrame(frame, isMaskLayer);
}

/**
 * Tells whether one mask-pair frame starts a Motion span the sampler reads.
 * The same readable single-frame Graphic (or mask-layer MovieClip) target rule applies; a Motion
 * span is sampled, never converted.
 * @param frame Layer frame record.
 * @param isMaskLayer Whether the layer is the mask layer of its pair.
 * @returns True when the frame starts a supported Motion mask span.
 */
function maskMotionFrame(frame, isMaskLayer) {
    return !!frame && frame.tweenType === "motion object" && !!maskInstanceFrame(frame, isMaskLayer);
}

/**
 * Tells whether an instance can become an instance row in the current scope.
 * A MovieClip row is limited to the stage: a nested clip would follow its parent's time remap
 * and wrap or freeze with it, while a published nested clip plays on its own.
 * A tween on the target keeps the row: a Classic tween leaves the playback unchanged
 * ("Ticket 01 MovieClip across a Classic tween" in docs/animate-quirks.md).
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Animate symbol instance.
 * @param allowMovieClip Whether the scope may write a MovieClip row.
 * @returns True for a planned Graphic (or allowed MovieClip) with a wire matrix and playback.
 */
function instanceRowEligible(state, instance, allowMovieClip) {
    var plannedSymbols = state.plannedSymbols;
    var item = instance.libraryItem;
    if (!item || !item.timeline) return false;
    var symbolType = instanceBehavior(instance);
    if (symbolType !== SYMBOL_GRAPHIC && !(allowMovieClip && symbolType === SYMBOL_MOVIE_CLIP)) return false;
    if (instanceAlpha(instance) === null) return false;
    if (!plannedSymbols["$" + item.name]) return false;
    if (!instanceMatrixOk(instance.matrix)) return false;
    return symbolType === SYMBOL_MOVIE_CLIP || !!instancePlayback(instance, item);
}

/**
 * Records a symbol definition for the A sections and returns its planned entry.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Animate Library item.
 * @returns Planned symbol entry, or undefined when the item is not planned.
 */
function useSymbol(state, item) {
    var plannedSymbols = state.plannedSymbols, usedOrder = state.usedOrder, usedSymbols = state.usedSymbols;
    var key = "$" + item.name;
    var entry = plannedSymbols[key];
    if (!entry) return undefined;
    if (!usedSymbols[key]) {
        usedSymbols[key] = entry;
        usedOrder.push(entry);
    }
    return entry;
}

/**
 * Scans one Library item for tween frames the export must bake.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Animate Library item.
 * @param ancestors Active item names for cycle protection.
 * @param planChildren Whether Graphic child items may become symbol definitions.
 */
function scanItem(state, item, ancestors, planChildren) {
    var tweenItems = state.tweenItems, tweenScanned = state.tweenScanned;
    if (!item || !item.timeline) return;
    var key = "$" + item.name;
    if (ancestors[key] || tweenScanned[key]) return;
    tweenScanned[key] = true;
    var childAncestors = {}, ancestorName;
    for (ancestorName in ancestors) childAncestors[ancestorName] = true;
    childAncestors[key] = true;
    var symbolTimeline = item.timeline;
    for (var layerIndex = 0; layerIndex < symbolTimeline.layers.length; layerIndex++) {
        var layer = symbolTimeline.layers[layerIndex];
        var layerType = layer.layerType;
        if (layerType === "mask" || layerType === "masked") {
            // A mask pair's Classic or Motion span needs the copy (conversion or sampling), so the
            // owning item must be baked; its content is read as a contour, so the scan stops here.
            for (var maskFrameIndex = 0; maskFrameIndex < symbolTimeline.frameCount; maskFrameIndex++) {
                var maskSpanFrame = layer.frames[maskFrameIndex];
                if (maskClassicFrame(maskSpanFrame, layerType === "mask") ||
                    maskMotionFrame(maskSpanFrame, layerType === "mask")) {
                    tweenItems[key] = item.name;
                    state.plannedTween = true;
                    break;
                }
            }
            continue;
        }
        for (var frameIndex = 0; frameIndex < symbolTimeline.frameCount; frameIndex++) {
            var frame = layer.frames[frameIndex];
            if (!frame) continue;
            if (isBakeableTween(frame)) {
                tweenItems[key] = item.name;
                state.plannedTween = true;
            }
            var elements = frame.elements || [];
            for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                var element = elements[elementIndex];
                if (!symbolElement(element) || !element.libraryItem) continue;
                var symbolType = instanceBehavior(element);
                // Graphic children keep one shared definition, and a MovieClip is planned too so the
                // hoist pass can reference it as a definition; a MovieClip below a MovieClip stays
                // flattened and never takes a row, so planning it only costs a scan.
                if (planChildren && (symbolType === SYMBOL_GRAPHIC || symbolType === SYMBOL_MOVIE_CLIP) &&
                    symbolEligible(element.libraryItem)) {
                    planSymbol(state, element.libraryItem, childAncestors);
                } else {
                    scanItem(state, element.libraryItem, childAncestors, false);
                }
            }
        }
    }
}

/**
 * Plans one symbol definition and every Graphic symbol it can place as a definition.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Animate Library item.
 * @param ancestors Active item names for cycle protection.
 * @returns True when the item is (or already was) planned.
 */
function planSymbol(state, item, ancestors) {
    var plannedOrder = state.plannedOrder, plannedSymbols = state.plannedSymbols;
    var key = "$" + item.name;
    if (ancestors[key] || !symbolEligible(item)) return false;
    if (plannedSymbols[key]) return true;
    var entry = { name: item.name, item: item, frames: item.timeline.frameCount };
    plannedSymbols[key] = entry;
    plannedOrder.push(entry);
    scanItem(state, item, ancestors, true);
    return true;
}

/**
 * Collects every reachable Library item that reads a Motion span, including items that are
 * flattened instead of exported as a precomp, so their spans are sampled on the copy or diagnosed.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Library item to scan.
 * @param ancestors Active item names for cycle protection.
 * @returns Nothing.
 */
function collectMotionItems(state, item, ancestors) {
    if (!item || !item.timeline) return;
    var key = "$" + item.name;
    if (ancestors[key] || state.motionScanned[key]) return;
    state.motionScanned[key] = true;
    if (timelineHasMotionSpan(item.timeline)) state.motionItems.push(item.name);
    var childAncestors = {}, ancestorName;
    for (ancestorName in ancestors) childAncestors[ancestorName] = true;
    childAncestors[key] = true;
    var timeline = item.timeline;
    for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
        var layer = timeline.layers[layerIndex];
        if (layer.layerType === "mask" || layer.layerType === "masked") continue;
        var frames = layer.frames || [];
        for (var frameIndex = 0; frameIndex < frames.length; frameIndex++) {
            var frame = frames[frameIndex];
            var elements = frame && frame.elements ? frame.elements : [];
            for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                var element = elements[elementIndex];
                if (symbolElement(element) && element.libraryItem) {
                    collectMotionItems(state, element.libraryItem, childAncestors);
                }
            }
        }
    }
}

/**
 * Plans the stage's Graphic and MovieClip symbols exposed anywhere in the exported range.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param sourceTimeline Main Animate timeline.
 * @param from First exported frame index.
 * @param to Last exported frame index.
 */
function planStageSymbols(state, sourceTimeline, from, to) {
    for (var layerIndex = 0; layerIndex < sourceTimeline.layers.length; layerIndex++) {
        var layer = sourceTimeline.layers[layerIndex];
        if (layer.layerType === "mask" || layer.layerType === "masked") continue;
        for (var frameIndex = from; frameIndex <= to; frameIndex++) {
            var frame = layer.frames[frameIndex];
            var elements = frame && frame.elements ? frame.elements : [];
            for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                var element = elements[elementIndex];
                if (!symbolElement(element) || !element.libraryItem) continue;
                var symbolType = instanceBehavior(element);
                if (symbolType !== SYMBOL_GRAPHIC && symbolType !== SYMBOL_MOVIE_CLIP) continue;
                // Motion spans read through a flattened symbol still need sampling on the copy.
                collectMotionItems(state, element.libraryItem, {});
                planSymbol(state, element.libraryItem, {});
            }
        }
    }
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

/**
 * Enters and leaves a Library item so its timeline reads as saved on the disposable copy.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param item Animate Library item.
 * @returns Nothing.
 */
function refreshItem(state, item) {
    var doc = state.doc, enteredSymbolItems = state.enteredSymbolItems;
    // Only the disposable copy needs its item timelines refreshed after baking; entering an item
    // in the original document marks it modified.
    if (!state.needsCopy) return;
    var itemKey = "$" + item.name;
    if (enteredSymbolItems[itemKey]) return;
    doc.library.editItem(item.name);
    doc.exitEditMode();
    enteredSymbolItems[itemKey] = true;
}

/**
 * Finds a Library item by name in the active document.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param name Library item name.
 * @returns The current document's item, or null when it is unavailable.
 */
function libraryItemByName(state, name) {
    var cache = state.libraryItems, key = "$" + name;
    if (cache[key] !== undefined) return cache[key];
    var doc = state.doc;
    var items = doc.library && doc.library.items ? doc.library.items : null;
    if (!items) return null;
    var found = null;
    for (var itemIndex = 0; itemIndex < items.length; itemIndex++) {
        if (items[itemIndex] && items[itemIndex].name === name) {
            found = items[itemIndex];
            break;
        }
    }
    // Cache misses too: a hoisted run asks for the same unavailable name on every frame.
    cache[key] = found;
    return found;
}

/**
 * Composes a parent matrix with a child instance matrix.
 * @param parent Composed parent matrix, or null for the stage.
 * @param matrix Child instance matrix.
 * @returns Composed matrix, or null when a component is unreadable.
 */
function composeInstanceMatrix(parent, matrix) {
    if (!matrix) return null;
    var values = [matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty];
    for (var valueIndex = 0; valueIndex < values.length; valueIndex++) {
        if (!isFinite(values[valueIndex])) return null;
    }
    if (!parent) return { a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d, tx: matrix.tx, ty: matrix.ty };
    return {
        a: parent.a * matrix.a + parent.c * matrix.b,
        b: parent.b * matrix.a + parent.d * matrix.b,
        c: parent.a * matrix.c + parent.c * matrix.d,
        d: parent.b * matrix.c + parent.d * matrix.d,
        tx: parent.a * matrix.tx + parent.c * matrix.ty + parent.tx,
        ty: parent.b * matrix.tx + parent.d * matrix.ty + parent.ty
    };
}

/**
 * Clamps one color-effect percent to the 0-100 layer range.
 * @param value Raw percent.
 * @returns Clamped percent; 100 when unreadable.
 */
function clampPercent(value) {
    var percent = Number(value);
    if (!isFinite(percent)) return 100;
    return Math.max(0, Math.min(100, percent));
}

/**
 * Reads an instance's own alpha; other color modes are unsupported (color-effect).
 * @param instance Animate symbol instance.
 * @returns Alpha 0-100, or null for a non-alpha color effect.
 */
function instanceAlpha(instance) {
    if (!instance || !instance.colorMode || instance.colorMode === "none") return 100;
    // The inspector/tool path stores alpha as "alpha"; a direct percent write reads "advanced",
    // which the spec keeps out of scope with brightness/tint. Probe: docs/animate-quirks.md.
    if (instance.colorMode !== "alpha") return null;
    return clampPercent(instance.colorAlphaPercent);
}
