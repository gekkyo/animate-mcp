// @requires shared/export-common, lottie/contours, lottie/tween-group, lottie/movie-script
(function () {
    var doc = fl.getDocumentDOM();
    if (!doc) {
        throw new Error("No active Animate document.");
    }
    var isCanvas = doc.type === "htmlcanvas";
    var originalDoc = doc;
    var originalPathURI = doc.pathURI;
    var originalName = doc.name;
    var originalTimeline = doc.getTimeline();
    var originalFrame = originalTimeline.currentFrame;
    var originalModified = null;
    var targetPathURI = originalPathURI;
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
    var tweenMovieScriptPlans = {};
    // Library item names ("$name" keys) that own a tween frame reachable from the exported range
    // or from a symbol section the export writes.
    var tweenItems = {};
    // Tween conversion outcomes keyed by "$scope|layer|frame".
    var bakeResults = {};
    var motionMatrices = {};
    var motionAlphas = {};
    // Motion alpha curves keyed by "$scope|layer|spanStart", and the span start for every frame they cover.
    var motionAlphaCurves = {}, motionAlphaCurveFrames = {};
    // Motion transform data (p/r/s curves or bakes) and the span start for every frame it covers.
    var motionTransformData = {}, motionTransformFrames = {}, motionTransformEmitted = {};
    // Frames whose whole transform is curved: their sampled bake needs no tween-baked diagnostic.
    var motionCurveFrameKeys = {};
    // A layer with overlapping Motion spans stays flattened so two rows never cover one frame.
    var motionSpanEnds = {}, motionSpanStarts = {}, motionSpanDisabled = {};
    // Extraction-time opacity rows and curve usage, per scope.
    var scopeOpacityRows = {}, scopeCurves = {}, scopeCurveSlots = {}, scopeCurveDisabled = {};
    var scopeEase = {}, scopeGroups = {};
    // Authoring keyframe starts per "$scope" and layer, captured before conversion turns every
    // tween frame into a keyframe; a multi-frame Graphic restarts its playhead at each, a MovieClip
    // keeps playing across them.
    var scopeKeyframes = {};
    var groupStarts = {}, groupSuppress = {}, groupSlots = {}, scopeSlots = {};
    // Per-scope transform spans mutated by the shared group helpers (lottie/tween-group.jsfl).
    var groupState = { groupSpans: [], groupStarts: groupStarts, groupSuppress: groupSuppress,
        groupSlots: groupSlots, bakeResults: bakeResults,
        firstFrame: firstFrame, lastFrame: lastFrame };
    // Symbol definitions the wire may reference, in discovery order.
    var plannedSymbols = {}, plannedOrder = [], plannedTween = false, tweenScanned = {};
    // Symbol instances that could not hold one sibling slot; extraction bakes them instead.
    var nestedDisabled = {};
    // Symbol type tokens as Animate reports them on an instance.
    var SYMBOL_GRAPHIC = "graphic", SYMBOL_MOVIE_CLIP = "movie clip";
    // Symbol definitions whose local content bounds were measured for the viewport offset.
    var symbolBoundsCache = {};
    // Non-rotating span decisions: instance placements per item and whether its content is one path.
    var instancePlacements = {}, compactContent = {};
    var usedSymbols = {}, usedOrder = [];
    // Instance rows already written for the current scope attempt, keyed by scope|layer|element|visible start.
    var emittedInstances = {};
    // Origin frames already walked in the current scope attempt, keyed by behavior, layer and start.
    var instanceOrigins = {};
    /**
     * Resolves the symbol frame shared by tween preflight and extraction.
     * @param instance Animate symbol instance.
     * @param elapsedFrame Frames since the instance exposure began.
     * @param item Animate Library item.
     * @param symbolTimeline Symbol timeline.
     * @param scriptPlans MovieClip frame-script playback plans.
     * @returns Playback frame and diagnostic kind, or null for unsupported playback.
     */
    function symbolFrame(instance, elapsedFrame, item, symbolTimeline, scriptPlans) {
        var symbolType = instanceBehavior(instance);
        var first = symbolType === SYMBOL_GRAPHIC ? Number(instance.firstFrame) : 0;
        var loop = symbolType === SYMBOL_GRAPHIC ? String(instance.loop || "loop") : "loop";
        var length = symbolTimeline.frameCount || 1;
        if (!isFinite(first) || first < 0 ||
            (loop !== "loop" && loop !== "play once" && loop !== "single frame")) return null;
        var frame = loop === "loop"
            ? (first + elapsedFrame) % length
            : loop === "play once"
                ? Math.min(first + elapsedFrame, length - 1)
                : Math.min(first, length - 1);
        if (symbolType === SYMBOL_MOVIE_CLIP) {
            var playback = moviePlayhead(item, elapsedFrame, scriptPlans);
            if (playback.kind) return { frame: frame, kind: playback.kind };
            frame = playback.frame;
        }
        return { frame: frame, kind: null };
    }
    /**
     * Returns the inner frame a MovieClip's runtime playback reaches after elapsed frames.
     * @param item Animate Library item.
     * @param elapsed Frames since the instance appeared in its parent timeline.
     * @param scriptPlans Frame-script playback plans to reuse.
     * @returns Playback frame and diagnostic kind, or the simple-loop fallback frame.
     */
    function moviePlayhead(item, elapsed, scriptPlans) {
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
     * @param instance Animate symbol instance.
     * @param elapsedFrame Frames since the instance exposure began.
     * @param ancestors Active Library item names for cycle protection.
     * @returns True when a reachable inner frame is a tween span; owning items are recorded in tweenItems.
     */
    function symbolHasTween(instance, elapsedFrame, ancestors) {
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
        var playback = symbolFrame(instance, elapsedFrame, item, symbolTimeline, tweenMovieScriptPlans);
        if (!playback) return false;
        var innerFrame = playback.frame;
        var nextAncestors = ancestors.slice(0);
        nextAncestors.push(itemKey);
        var found = false;
        for (var symbolLayer = 0; symbolLayer < symbolTimeline.layers.length; symbolLayer++) {
            var symbolLayerInfo = symbolTimeline.layers[symbolLayer];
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
                    symbolHasTween(child, innerFrame - Number(frame.startFrame || 0), nextAncestors)) found = true;
            }
        }
        return found;
    }
    /**
     * Detects tween spans that the requested stage frames will read.
     * @param sourceTimeline Main Animate timeline.
     * @param from First zero-based frame.
     * @param to Last zero-based frame.
     * @returns True when an exported stage or symbol frame is a tween.
     */
    function hasTweenInRange(sourceTimeline, from, to) {
        var found = false;
        for (var stageFrame = from; stageFrame <= to; stageFrame++) {
            for (var stageLayer = 0; stageLayer < sourceTimeline.layers.length; stageLayer++) {
                var layer = sourceTimeline.layers[stageLayer];
                var frame = layer.frames[stageFrame];
                var elements = frame ? frame.elements : null;
                if (!elements || layer.layerType === "mask" || layer.layerType === "masked") continue;
                if (isBakeableTween(frame)) found = true;
                for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                    var element = elements[elementIndex];
                    if ((element.elementType === "instance" || element.instanceType === "symbol") &&
                        symbolHasTween(element, stageFrame - Number(frame.startFrame || 0), [])) found = true;
                }
            }
        }
        return found;
    }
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
     * @returns True when the item has a 1..240 frame timeline.
     */
    function symbolEligible(item) {
        var symbolTimeline = item && item.timeline;
        return !!symbolTimeline && symbolTimeline.frameCount >= 1 && symbolTimeline.frameCount <= 240;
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
     * Finds the frame a run's playhead counts from.
     * ADR 0008: a MovieClip counts from the first frame of its continuous appearance, which can lie
     * before the exported range; a keyframe that only moves it does not restart it, and a keyframe
     * that changes the item or its behavior continues the same playhead (live probe: a Graphic
     * prefix followed by a MovieClip at a tween keyframe keeps counting from the appearance, and a
     * per-instance behavior write is ignored by the published movie). A Graphic restarts at the
     * keyframe that holds the run. Results are cached per extraction attempt: the walk otherwise
     * runs again for every output frame of one appearance.
     * @param layer Layer that holds the instance.
     * @param layerIndex Zero-based scope layer index (cache key).
     * @param frameIndex Zero-based scope frame the run starts on.
     * @param itemName Library item name the appearance must keep.
     * @param movieClip Whether the run plays as a MovieClip.
     * @returns Zero-based origin frame.
     */
    function instanceOrigin(layer, layerIndex, frameIndex, itemName, movieClip) {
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
    function instanceRun(instance, layer, layerIndex, frameIndex, from, to, allowMovieClip, scopeKey) {
        var itemName = instance.libraryItem ? instance.libraryItem.name : "";
        var symbolType = instanceBehavior(instance);
        var movieClip = symbolType === SYMBOL_MOVIE_CLIP;
        // Every frame the layer renders must hold one eligible instance. A tweened frame, a raw shape,
        // an ineligible symbol or a second element writes its own contour slot on that frame, so an
        // instance row would share a slot with a contour and the converter would refuse the export.
        // Blank frames only bound the run; the layer reserves their slot (see extractScope).
        for (var probe = from; probe <= to; probe++) {
            var probeFrame = layer.frames[probe];
            if (!probeFrame) continue;
            var probeElements = probeFrame.elements;
            if (!probeElements || !probeElements.length) continue;
            // A Motion frame with its own instance row is not part of a static run.
            var probeMotion = motionTransformFrames[bakeKey(scopeKey, layerIndex, probe)] !== undefined;
            if ((probeFrame.tweenType && probeFrame.tweenType !== "none" && !probeMotion) ||
                probeElements.length !== 1 || !instanceRowEligible(probeElements[0], allowMovieClip)) return null;
        }
        /**
         * Reads the slot on one frame when it holds the same item.
         * @param index Zero-based scope frame.
         * @returns The frame's instance, or null when the slot is not a static symbol element.
         */
        function readSlot(index) {
            if (index < from || index > to) return null;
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
        var first = readSlot(frameIndex);
        if (!first) return null;
        var start = frameIndex, end = frameIndex, previous, next;
        // A Graphic restarts from its firstFrame on a keyframe, so its run stays inside the keyframe
        // that holds the current frame; a MovieClip keeps the item's own playback across keyframes.
        var limit = movieClip ? from : Math.max(from, Number(layer.frames[frameIndex].startFrame || 0));
        while (start > limit) {
            previous = readSlot(start - 1);
            if (!previous || !sameInstance(first, previous)) break;
            start--;
        }
        while (end < to) {
            next = readSlot(end + 1);
            if (!next || !sameInstance(first, next) || (!movieClip && startsKeyframe(end + 1))) break;
            end++;
        }
        // A moved MovieClip is still the same playing instance, so its playhead counts from the frame
        // where the item first appears without a gap, across the range start (instanceOrigin); a
        // Graphic counts from its keyframe start.
        var origin = instanceOrigin(layer, layerIndex, start, itemName, movieClip);
        return { instance: first, start: start, end: end, origin: origin };
    }
    /**
     * Reads the local content bounds of a symbol definition, including nested placements.
     * @param item Animate Library item.
     * @param ancestors Active item names for cycle protection.
     * @returns Bounds in symbol-local coordinates, or null when the item is unusable.
     */
    function symbolBounds(item, ancestors) {
        var symbolTimeline = item && item.timeline;
        if (!symbolTimeline) return null;
        var key = "$" + item.name;
        if (symbolBoundsCache[key] !== undefined) return symbolBoundsCache[key];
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
            if (layer.layerType === "mask" || layer.layerType === "masked") continue;
            for (var frameIndex = 0; frameIndex < frameCount; frameIndex++) {
                var frame = layer.frames[frameIndex];
                var elements = frame && frame.elements ? frame.elements : [];
                for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                    var element = elements[elementIndex];
                    if (symbolElement(element)) {
                        var matrix = element.matrix;
                        var childItem = element.libraryItem;
                        var childBounds = childItem ? symbolBounds(childItem, nextAncestors) : null;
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
        symbolBoundsCache[key] = bounds;
        return bounds;
    }
    /**
     * Computes the non-negative viewport shift that moves a symbol's content into a precomp viewport.
     * @param item Animate Library item.
     * @returns Viewport offset in symbol-local coordinates.
     */
    function symbolViewportOffset(item) {
        var bounds = symbolBounds(item, {});
        if (!bounds) return { x: 0, y: 0 };
        // Keep one pixel of margin so anti-aliased edges at zero are not clipped.
        return { x: bounds.minX < 0 ? -bounds.minX + 1 : 0, y: bounds.minY < 0 ? -bounds.minY + 1 : 0 };
    }
    /**
     * Tells whether an instance can become an instance row in the current scope.
     * A MovieClip row is limited to the stage: a nested clip would follow its parent's time remap
     * and wrap or freeze with it, while a published nested clip plays on its own.
     * A tween on the target keeps the row: a Classic tween leaves the playback unchanged
     * ("Ticket 01 MovieClip across a Classic tween" in docs/animate-quirks.md).
     * @param instance Animate symbol instance.
     * @param allowMovieClip Whether the scope may write a MovieClip row.
     * @returns True for a planned Graphic (or allowed MovieClip) with a wire matrix and playback.
     */
    function instanceRowEligible(instance, allowMovieClip) {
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
     * @param item Animate Library item.
     * @returns Planned symbol entry, or undefined when the item is not planned.
     */
    function useSymbol(item) {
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
     * Escapes a Library item name for the wire.
     * @param value Text to encode.
     * @returns encodeURIComponent-encoded text.
     */
    function wireName(value) {
        return encodeURIComponent(String(value));
    }
    /**
     * Writes one instance row and remembers its sibling slot for later frames.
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
    function registerInstance(instance, scopeKey, layerIndex, elementIndex, slot, elapsed, visibleStart, visibleEnd,
        layerName) {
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
        if (!useSymbol(item)) return null;
        var alpha = instanceAlpha(instance);
        if (alpha === null) return null;
        var name = String(instance.name || item.name);
        var matrix = instance.matrix;
        // The exported animation starts at the range start, so the row carries the playback position
        // reached by then; the converter remaps elapsed parent frames from there.
        var length = item.timeline.frameCount || 1;
        var first, firstFrame, playheads = null;
        if (playback.playback === "movieclip") {
            // Runtime playback: simple looping until a stop() holds, as the frame-script plan says.
            playheads = [];
            for (var offset = 0; offset < visibleEnd - visibleStart; offset++) {
                var stepped = moviePlayhead(item, elapsed + offset, movieScriptPlans);
                if (offset === 0 && stepped.kind) diag(fromFor(scopeKey) + visibleStart, layerName, stepped.kind);
                playheads.push(stepped.frame);
            }
            firstFrame = playheads[0];
        } else {
            first = Math.min(playback.firstFrame, length - 1);
            firstFrame = playback.playback === "single" ? first :
                playback.playback === "once" ? Math.min(first + elapsed, length - 1) : (first + elapsed) % length;
        }
        // Field order is defined by server/src/tools/lottie/protocol.ts.
        output.push("I|" + slot + "|" + wireName(item.name) + "|" + wireName(name) + "|" + playback.playback + "|" +
            firstFrame + "|" + visibleStart + "|" + visibleEnd + "|" + matrix.a + "|" + matrix.b + "|" +
            matrix.c + "|" + matrix.d + "|" + matrix.tx + "|" + matrix.ty + "|" + alpha +
            (playheads ? "|" + playheads.join(",") : ""));
        // A swapped layer item starts its own run with its own visible range; the two runs never share
        // a frame, so both keep the layer's stacking index. Giving the second run a free index instead
        // would land it on another layer's contour slot, which the converter refuses.
        emittedInstances[key] = { slot: slot };
        return emittedInstances[key];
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
     * Appends one Motion span's pivot and p/r/s curve rows.
     * @param scopeKey Scope wire key.
     * @param spanStart First span frame (absolute in the scope).
     * @param slot Sibling slot of the instance row.
     * @param data Transform data from motionTransformFromSpan.
     */
    function emitMotionTransformRows(scopeKey, spanStart, slot, data) {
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
    function motionInstanceRow(element, layer, frameIndex, spanStart, scopeKey, layerIndex, elementIndex, slot,
        layerName) {
        var data = motionTransformData[bakeKey(scopeKey, layerIndex, spanStart)];
        if (!data) return null;
        for (var probe = spanStart; probe <= data.end; probe++) {
            var probeFrame = layer.frames[probe];
            var probeElements = probeFrame && probeFrame.elements;
            if (!probeElements || probeElements.length !== 1 || !symbolElement(probeElements[0]) ||
                !sameMotionInstance(element, probeElements[0])) return null;
        }
        var matrix = motionMatrices[bakeKey(scopeKey, layerIndex, spanStart)];
        if (!matrix) return null;
        var motionElement = instanceWithMatrix(element, matrix, data.alpha);
        if (!instanceRowEligible(motionElement, scopeKey === "")) return null;
        var item = element.libraryItem;
        var movieClip = instanceBehavior(element) === SYMBOL_MOVIE_CLIP;
        var origin = instanceOrigin(layer, layerIndex, spanStart, item.name, movieClip);
        var info = registerInstance(motionElement, scopeKey, layerIndex, elementIndex, slot, spanStart - origin,
            spanStart - fromFor(scopeKey), data.end - fromFor(scopeKey) + 1, layerName);
        var emittedKey = bakeKey(scopeKey, layerIndex, spanStart) + "|" + slot;
        if (info && !motionTransformEmitted[emittedKey]) {
            motionTransformEmitted[emittedKey] = true;
            emitMotionTransformRows(scopeKey, spanStart, slot, data);
        }
        return info;
    }
    /**
     * Scans one Library item for tween frames the export must bake.
     * @param item Animate Library item.
     * @param ancestors Active item names for cycle protection.
     * @param planChildren Whether Graphic child items may become symbol definitions.
     */
    function scanItem(item, ancestors, planChildren) {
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
            if (layer.layerType === "mask" || layer.layerType === "masked") continue;
            for (var frameIndex = 0; frameIndex < symbolTimeline.frameCount; frameIndex++) {
                var frame = layer.frames[frameIndex];
                if (!frame) continue;
                if (isBakeableTween(frame)) {
                    tweenItems[key] = item.name;
                    plannedTween = true;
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
                        planSymbol(element.libraryItem, childAncestors);
                    } else {
                        scanItem(element.libraryItem, childAncestors, false);
                    }
                }
            }
        }
    }
    /**
     * Plans one symbol definition and every Graphic symbol it can place as a definition.
     * @param item Animate Library item.
     * @param ancestors Active item names for cycle protection.
     * @returns True when the item is (or already was) planned.
     */
    function planSymbol(item, ancestors) {
        var key = "$" + item.name;
        if (ancestors[key] || !symbolEligible(item)) return false;
        if (plannedSymbols[key]) return true;
        var entry = { name: item.name, item: item, frames: item.timeline.frameCount };
        plannedSymbols[key] = entry;
        plannedOrder.push(entry);
        scanItem(item, ancestors, true);
        return true;
    }
    /**
     * Plans the stage's Graphic and MovieClip symbols exposed anywhere in the exported range.
     * @param sourceTimeline Main Animate timeline.
     * @param from First exported frame index.
     * @param to Last exported frame index.
     */
    function planStageSymbols(sourceTimeline, from, to) {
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
                    planSymbol(element.libraryItem, {});
                }
            }
        }
    }
    planStageSymbols(timeline, firstFrame, lastFrame);
    var hasTween = hasTweenInRange(timeline, firstFrame, lastFrame) || plannedTween;
    // A temp copy can lose relative AS3 dependencies; a sibling copy can lose sound source links.
    // HTML5 Canvas documents do not expose the AS3-only members; treat them as having none.
    var sourceDocClass = "", sourceAs3Path = "";
    try {
        sourceDocClass = doc.docClass || "";
        sourceAs3Path = doc.as3SourcePath || "";
    } catch (sourceError) {
        sourceDocClass = "";
        sourceAs3Path = "";
    }
    var skipCopyForSourceLinks = hasTween && originalPathURI && (sourceDocClass || sourceAs3Path);
    var needsCopy = hasTween && originalPathURI && !skipCopyForSourceLinks;
    if (needsCopy) {
        if (typeof originalDoc.isModified !== "function") {
            throw new Error("Animate cannot report unsaved edits; cannot export a tween span safely.");
        }
        originalModified = originalDoc.isModified();
        if (originalModified === true) {
            throw new Error("The document has a tween span and unsaved edits; save and run again before exporting Lottie.");
        }
    }
    var copyURI = null;
    var copyPlatformPath = null;
    var copyDoc = null;
    /**
     * Tells whether a keyframe uses an instance color effect, which extraction does not flatten.
     * @param keyFrame Animate frame object at a span's start or end keyframe, or undefined.
     * @returns True when any element has a color mode other than none.
     */
    function keyHasColorEffect(keyFrame) {
        var keyElements = keyFrame && keyFrame.elements ? keyFrame.elements : [];
        for (var keyIndex = 0; keyIndex < keyElements.length; keyIndex++) {
            if (keyElements[keyIndex].colorMode && keyElements[keyIndex].colorMode !== "none") return true;
        }
        return false;
    }
    /**
     * Converts tween spans of one timeline to keyframes and records the conversion outcomes.
     * Spans stay unconverted (so they keep the `tween` diagnostic) when they change a color effect,
     * when Animate refuses the conversion, or when readback shows frames that are still not keyframes.
     * @param spanTimeline Timeline of the disposable copy (main timeline or a Library item timeline).
     * @param scope Library item name, or an empty string for the main timeline.
     * @param from First zero-based frame that must be baked.
     * @param to Last zero-based frame that must be baked.
     */
    function bakeSpans(spanTimeline, scope, from, to) {
        var mapKey = scopeMapKey(scope);
        // The stage is the only scope with an empty key, so it alone may write a MovieClip row.
        var stageScope = scope === "";
        var easeSpans = scopeEase[mapKey] || (scopeEase[mapKey] = []);
        var groupSpans = scopeGroups[mapKey] || (scopeGroups[mapKey] = []);
        var keyframeStarts = scopeKeyframes[mapKey] || (scopeKeyframes[mapKey] = {});
        groupState.groupSpans = groupSpans;
        groupState.groupSlots = groupSlots[mapKey] || (groupSlots[mapKey] = {});
        for (var spanLayer = 0; spanLayer < spanTimeline.layers.length; spanLayer++) {
            var spanLayerInfo = spanTimeline.layers[spanLayer];
            if (spanLayerInfo.layerType === "mask" || spanLayerInfo.layerType === "masked") continue;
            keyframeStarts[spanLayer] = authoringKeyframeStarts(spanLayerInfo.frames, from, to);
            var spanIndex = 0;
            var layerGroups = [], layerTweens = 0;
            while (spanIndex < spanLayerInfo.frames.length) {
                var spanFrame = spanLayerInfo.frames[spanIndex];
                var readLength = Number(spanFrame && spanFrame.duration);
                var validLength = isFinite(readLength) && readLength > 0 && Math.floor(readLength) === readLength;
                var spanLength = validLength ? readLength : 1;
                var spanStart = spanIndex;
                spanIndex += spanLength;
                var type = spanFrame && spanFrame.tweenType;
                var kind = type === "motion" ? "classic" : type === "shape" ? "shape" : null;
                // Any tween intersecting the range blocks grouping this layer unless it is a candidate.
                if (type && type !== "none" && spanStart <= to && spanIndex > from) layerTweens++;
                // An unreadable duration leaves the span's extent unknown, so it is not baked.
                if (!kind || !validLength || spanFrame.startFrame !== spanStart ||
                    spanStart > to || spanIndex - 1 < from ||
                    !spanLayerInfo.frames[spanIndex] ||
                    keyHasColorEffect(spanFrame) || keyHasColorEffect(spanLayerInfo.frames[spanIndex])) continue;
                var result = kind, ease = spanFrame.tweenEasing;
                // The Animate probe confirmed the flags for shared and position-only custom curves.
                var customEase = spanFrame.hasCustomEase === true || spanFrame.useSingleEaseCurve === false;
                try {
                    spanTimeline.currentLayer = spanLayer;
                    spanTimeline.convertToKeyframes(spanStart, spanIndex);
                } catch (convertError) {
                    result = "convert-failed";
                }
                for (var checkFrame = spanStart; result === kind && checkFrame < spanIndex; checkFrame++) {
                    var convertedFrame = spanLayerInfo.frames[checkFrame];
                    if (!convertedFrame || convertedFrame.startFrame !== checkFrame) {
                        result = "not-keyframed";
                    }
                }
                // A span that starts before the exported range keeps the group/rotation decisions: its
                // converted copy carries the full-span endpoints/ease, and the converter's G keys keep
                // the full span so every exported frame shows the full-export pose. The compact E path
                // still needs both endpoints inside the range below.
                if (result === "classic" && (customEase || typeof ease === "number") &&
                    spanIndex - spanStart > 1) {
                    var beforeRange = spanStart < from;
                    var startEl = spanLayerInfo.frames[spanStart].elements.length === 1 && spanLayerInfo.frames[spanStart].elements[0];
                    var endEl = spanLayerInfo.frames[spanIndex].elements.length === 1 && spanLayerInfo.frames[spanIndex].elements[0];
                    // Anchor-only Classic metadata can sit on a raw shape element, which has no matrix.
                    var endpoints = startEl && endEl && startEl.matrix && endEl.matrix;
                    var startAngle = endpoints ? Math.atan2(startEl.matrix.b, startEl.matrix.a) * 180 / Math.PI : 0;
                    var endAngle = endpoints ? Math.atan2(endEl.matrix.b, endEl.matrix.a) * 180 / Math.PI : 0;
                    var rawDelta = endpoints ? endAngle - startAngle : null;
                    // Identical matrices still differ by ~1e-12 through atan2; fold that noise to zero
                    // so a zero-turn span cannot gain a whole 360-degree turn from the positive modulo.
                    if (rawDelta !== null && Math.abs(rawDelta) < 0.001) rawDelta = 0;
                    // Saved-copy probe: auto ignores motionTweenRotateTimes (0->30 at times 1 and 2
                    // both total +30, equal endpoints total 0), so auto groups by the shortest signed
                    // endpoint delta like auto/0. Clockwise and counter-clockwise add whole signed
                    // turns on top of the positive-modulo endpoint delta (CW 0->30 x2 is +750, CCW is -1050).
                    var rawTimes = spanFrame.motionTweenRotateTimes;
                    // Out of scope: an undefined/null count (unset counts read back as auto/0), so
                    // this fallback assumes zero turns.
                    var turns = rawTimes === undefined || rawTimes === null ? 0 : Number(rawTimes);
                    // Probe: Animate stores the count as uint16 but interpolates the signed value;
                    // -1 reads back 65535 (CW 0->30/times=-1 totals -330) and -2 reads 65534.
                    // unverified: only -1/-2 were measured; other stored values above 32767 are
                    // assumed to follow the same int16 rule, and a wrong total bakes as group-out-of-tolerance.
                    if (turns > 32767) turns -= 65536;
                    var turnsValid = isFinite(turns) && Math.floor(turns) === turns;
                    var rotateMode = spanFrame.motionTweenRotate;
                    var knownMode = rotateMode === "auto" || rotateMode === "clockwise" || rotateMode === "counter-clockwise";
                    // Animate ignores the count for auto, so N > 2 shares the same total rule.
                    var eligible = knownMode && turnsValid;
                    var total = null;
                    if (eligible && endpoints) {
                        total = rotateMode === "auto" ? positiveModulo(rawDelta + 180) - 180
                            : rotateMode === "clockwise" ? positiveModulo(rawDelta) + 360 * turns
                                : -positiveModulo(-rawDelta) - 360 * turns;
                    }
                    // Metadata this exporter cannot honour only costs a span the compact E row when its
                    // endpoints actually rotate; a translate/scale-only span takes the decisions below.
                    if (endpoints && !eligible && Math.abs(rawDelta) > 0.001) result = "rotation-mode";
                    else if (total !== null && Math.abs(total) > 0.001) {
                        // A pre-range span is admitted as a row even for a compact target, matching the
                        // non-rotating branch below so its playhead carries the range-start offset.
                        var rotateTarget = instanceSpanTarget(spanLayerInfo.frames, spanIndex, startEl, stageScope,
                            beforeRange);
                        // Recorded slice: a multi-frame target admits only an auto/zero-turn span (the
                        // live-probed rotation; docs/adr/0008). Auto with a nonzero turn count or another
                        // mode keeps the rotation-mode bake, and the record keeps instanceTarget false so
                        // the layer still fits its rotation pivot instead of assuming the origin.
                        if (rotateTarget && !groupTargetFits(startEl.libraryItem, false) &&
                            (rotateMode !== "auto" || turns !== 0)) {
                            result = "rotation-mode";
                        } else {
                            result = addGroupSpan(layerGroups, spanLayerInfo.frames, spanLayer, spanStart, spanIndex,
                                ease, customEase, total, rotateTarget ? "rotation" : "shape", startEl);
                        }
                    } else if (instanceSpanTarget(spanLayerInfo.frames, spanIndex, startEl, stageScope, beforeRange)) {
                        // A non-rotating span on a nested Graphic or a stage MovieClip keeps one shared
                        // precomp instead of flattening the target per frame; the compact E path stays
                        // only for the single E-compactable placement (see keepsCompactPath).
                        result = addGroupSpan(layerGroups, spanLayerInfo.frames, spanLayer, spanStart, spanIndex,
                            ease, customEase, 0, "instance", startEl);
                    } else if (spanStart >= from && spanIndex <= to) {
                        var fallback = easeFallback(spanLayerInfo.frames, spanStart, spanIndex, ease, customEase);
                        if (fallback) result = fallback;
                        else easeSpans.push({ layer: spanLayer, start: spanStart, end: spanIndex, ease: ease });
                    }
                }
                for (var bakedFrame = spanStart; bakedFrame < spanIndex; bakedFrame++) {
                    bakeResults[bakeKey(scope, spanLayer, bakedFrame)] = result;
                }
            }
            if (layerGroups.length) {
                var groupFailure = commitGroupSpans(groupState, scope, spanLayerInfo.frames, spanLayer, layerGroups,
                    layerTweens, from, to);
                // Candidate spans bake if they cannot share one group transform, except a non-rotating
                // span on a one-frame symbol: that span took the compact E path on its own, so keep it.
                if (groupFailure) {
                    for (var groupIndex = 0; groupIndex < layerGroups.length; groupIndex++) {
                        var groupSpan = layerGroups[groupIndex];
                        var groupReason = groupFailure;
                        if (groupSpan.instanceTarget && groupSpan.end <= to) {
                            groupReason = easeFallback(spanLayerInfo.frames, groupSpan.start, groupSpan.end,
                                groupSpan.ease, groupSpan.customEase);
                            if (!groupReason) {
                                easeSpans.push({ layer: groupSpan.layer, start: groupSpan.start,
                                    end: groupSpan.end, ease: groupSpan.ease });
                                groupReason = "classic";
                            }
                        }
                        for (var groupFrame = groupSpan.start; groupFrame < groupSpan.end; groupFrame++) {
                            bakeResults[bakeKey(scope, spanLayer, groupFrame)] = groupReason;
                        }
                    }
                }
            }
        }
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
    function motionTransformFromSpan(xml, element, poses, spanStart, spanEnd, units, from, to) {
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
        var bounds = symbolBounds(element.libraryItem, {});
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
        var viewport = symbolViewportOffset(element.libraryItem);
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
     * @param state Saved state.
     */
    function restoreTimelineProbe(probeTimeline, state) {
        probeTimeline.currentLayer = state.layer;
        probeTimeline.currentFrame = state.frame;
        if (typeof probeTimeline.setSelectedFrames !== "function") return;
        if (state.selection && state.selection.length >= 3) {
            probeTimeline.currentLayer = state.selection[0];
            probeTimeline.setSelectedFrames(state.selection[1], state.selection[2]);
        } else {
            // Animate cannot clear a selection through setSelectedFrames; select the saved playhead frame.
            probeTimeline.setSelectedFrames(state.frame, state.frame + 1);
        }
    }
    /**
     * Tells whether a timeline holds a Motion span, so only those items are entered.
     * @param candidateTimeline Timeline to scan.
     * @returns True for at least one motion object layer frame.
     */
    function timelineHasMotionSpan(candidateTimeline) {
        if (!candidateTimeline || !candidateTimeline.layers) return false;
        for (var layerIndex = 0; layerIndex < candidateTimeline.layers.length; layerIndex++) {
            var frames = candidateTimeline.layers[layerIndex].frames || [];
            for (var frameIndex = 0; frameIndex < frames.length; frameIndex++) {
                if (frames[frameIndex] && frames[frameIndex].tweenType === "motion object") return true;
            }
        }
        return false;
    }
    /**
     * Samples supported Motion spans into per-frame matrices for the baked path.
     * @param spanTimeline Timeline of the scope being sampled (main or a Library item).
     * @param scope Library item name, or an empty string for the main timeline.
     * @param from First scope frame.
     * @param to Last scope frame.
     */
    function sampleMotionSpans(spanTimeline, scope, from, to) {
        var probeState = saveTimelineProbe(spanTimeline);
        try {
            for (var layerIndex = 0; layerIndex < spanTimeline.layers.length; layerIndex++) {
                var layerInfo = spanTimeline.layers[layerIndex];
                if (layerInfo.layerType === "mask" || layerInfo.layerType === "masked") continue;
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
                        // A one-frame record at the previous span's end is that span's terminal
                        // keyframe, already sampled with the span; a longer one is an adjacent span.
                        if (length === 1) continue;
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
                    if (!motionChannelsSupported(xml, alphaSupported)) continue;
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
                        motionAlphaCurveFromKeys(alphaKeys, frameIndex, alphaUnits, from, to) : null;
                    for (var sampledIndex = 0; sampledIndex < matrices.length; sampledIndex++) {
                        var key = bakeKey(scope, layerIndex, frameIndex + sampledIndex);
                        motionMatrices[key] = matrices[sampledIndex];
                        motionAlphas[key] = alphas[sampledIndex];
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
                        var transform = motionTransformFromSpan(xml, startElement, poses, frameIndex,
                            frameIndex + length, motionUnits, from, to);
                        if (transform) {
                            transform.alpha = alphas[0];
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
    /**
     * Samples supported Motion spans on the stage and in planned symbol timelines that hold one.
     */
    function sampleMotionTweens() {
        var stageState = saveTimelineProbe(timeline);
        try {
            sampleMotionSpans(timeline, "", firstFrame, lastFrame);
            for (var itemIndex = 0; itemIndex < plannedOrder.length; itemIndex++) {
                var entry = plannedOrder[itemIndex];
                if (!timelineHasMotionSpan(entry.item && entry.item.timeline)) continue;
                doc.library.editItem(entry.name);
                try {
                    var innerTimeline = doc.getTimeline();
                    sampleMotionSpans(innerTimeline, entry.name, 0, innerTimeline.frameCount - 1);
                } finally {
                    doc.exitEditMode();
                }
            }
        } finally {
            restoreTimelineProbe(timeline, stageState);
        }
    }
    /**
     * Bakes tweens on the copy's main timeline and in every Library item that owns a reachable tween.
     */
    function bakeTweens() {
        bakeSpans(timeline, "", firstFrame, lastFrame);
        for (var itemKey in tweenItems) {
            doc.library.editItem(tweenItems[itemKey]);
            try {
                var innerTimeline = doc.getTimeline();
                bakeSpans(innerTimeline, tweenItems[itemKey], 0, innerTimeline.frameCount - 1);
            } finally {
                doc.exitEditMode();
            }
        }
    }
    /**
     * Closes only the export copy, removes its file, and verifies the source remains active.
     * @returns Nothing.
     */
    function cleanupCopy() {
        if (copyDoc) {
            if (FLfile.uriToPlatformPath(copyDoc.pathURI) !== copyPlatformPath) {
                throw new Error("Refusing to close a document other than the disposable Lottie copy.");
            }
            copyDoc.close(false);
            copyDoc = null;
        }
        if (copyURI && FLfile.exists(copyURI)) {
            FLfile.remove(copyURI);
            if (FLfile.exists(copyURI)) throw new Error("Could not delete the disposable Lottie copy.");
        }
        if (fl.getDocumentDOM() !== originalDoc || originalDoc.pathURI !== originalPathURI ||
            originalTimeline.currentFrame !== originalFrame ||
            (originalModified !== null && originalDoc.isModified() !== originalModified)) {
            throw new Error("Lottie export changed the original document state.");
        }
    }
    // Motion spans sample live properties; with a copy they run on the copy, so the original document
    // is never entered or selected (its isModified/frame must match the pre-export fingerprint).
    if (needsCopy) {
        if (typeof FLfile.exists !== "function" || typeof FLfile.remove !== "function" ||
            typeof FLfile.uriToPlatformPath !== "function" || typeof FLfile.platformPathToURI !== "function" ||
            typeof doc.saveAsCopy !== "function" || typeof fl.openDocument !== "function" || !__copyDir) {
            throw new Error("Animate cannot create a disposable copy for tween export.");
        }
        var copyBase = __copyDir + (__copyDir.indexOf("\\") >= 0 ? "\\" : "/") + "lottie-export-" + new Date().getTime();
        copyURI = FLfile.platformPathToURI(copyBase + ".fla");
        var copyIndex = 1;
        while (FLfile.exists(copyURI)) {
            copyURI = FLfile.platformPathToURI(copyBase + "-" + copyIndex + ".fla");
            copyIndex++;
        }
        copyPlatformPath = FLfile.uriToPlatformPath(copyURI);
        try {
            doc.saveAsCopy(copyURI);
            if (!FLfile.exists(copyURI)) throw new Error("Animate did not create the disposable Lottie copy.");
            fl.openDocument(copyURI);
            var openedCopy = fl.getDocumentDOM();
            if (!openedCopy || FLfile.uriToPlatformPath(openedCopy.pathURI) !== copyPlatformPath) {
                throw new Error("Animate did not open the disposable Lottie copy.");
            }
            copyDoc = openedCopy;
            doc = copyDoc;
            targetPathURI = copyDoc.pathURI;
            timeline = doc.getTimeline();
            oldFrame = timeline.currentFrame;
            bakeTweens();
            sampleMotionTweens();
        } catch (copyError) {
            try {
                cleanupCopy();
            } catch (cleanupError) {
                // Preserve the failure that prevented copy setup.
            }
            throw copyError;
        }
    } else {
        // Without a copy (a Motion-only document), sample the original; extraction already enters
        // Library timelines in place for such documents (docs/animate-quirks.md).
        sampleMotionTweens();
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
            encodeURIComponent(originalName || "Untitled") +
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
    var metaRowCount = output.length;
    /**
     * Records one diagnostic row.
     * @param frameIndex Zero-based scope frame.
     * @param layerName Layer name.
     * @param kind Diagnostic kind.
     * @param reason Optional reason token (empty for kinds without one).
     */
    function diag(frameIndex, layerName, kind, reason) {
        // Field order is defined by server/src/tools/lottie/protocol.ts.
        output.push("D|" + frameIndex + "|" + encodeURIComponent(layerName) + "|" + kind + "|" + (reason || ""));
    }
    /**
     * Reports a tween's bake result and determines whether to skip the frame.
     * @param frame Stage or symbol frame being read.
     * @param key Bake lookup key for the frame.
     * @param frameIndex Zero-based output frame.
     * @param layerName Output layer name.
     * @param allowCurveSuppression Whether a fully curved Motion span may drop its bake diagnostic.
     * @returns True if the tween could not be exported.
     */
    function skipTweenFrame(frame, key, frameIndex, layerName, allowCurveSuppression) {
        var outcome = tweenFrameOutcome(frame, key, allowCurveSuppression !== false);
        var result = bakeResults[key];
        if (outcome === "baked") {
            // Object results carry a reason (and optional detail); plain strings are the reason itself.
            var bakedReason = result && typeof result === "object"
                ? (result.detail ? result.reason + ";" + result.detail : result.reason)
                : result;
            diag(frameIndex, layerName, "tween-baked", bakedReason);
            return false;
        }
        if (outcome !== "omitted") return false;
        // Motion conversion left property keys and a stale matrix in the Animate probe.
        diag(frameIndex, layerName, "tween", result || (frame.tweenType === "motion object" ? "motion-not-supported" : ""));
        return true;
    }
    /**
     * Classifies one tween frame's bake result.
     * @param frame Frame record.
     * @param key Bake lookup key for the frame.
     * @param allowCurveSuppression Whether a fully curved Motion span may drop its bake diagnostic.
     * @returns "baked" for an informational bake, "omitted" when extraction drops the frame, else "".
     */
    function tweenFrameOutcome(frame, key, allowCurveSuppression) {
        var result = bakeResults[key];
        if (result && typeof result === "object") return "baked";
        if (result === "group") return "";
        // Some reasons carry a layer-scoped ";detail" suffix (e.g. classic;group=hold:gap@6, one-based).
        var token = typeof result === "string" ? result.split(";")[0] : result;
        if (token === "motion" && allowCurveSuppression && motionCurveFrameKeys[key]) return "";
        if (token === "classic" || token === "shape" || token === "motion" || token === "unsupported-ease" ||
            token === "ease-out-of-tolerance" || token === "rotation-mode" ||
            token === "skew" || token === "group-out-of-tolerance") return "baked";
        return result || (frame.tweenType && frame.tweenType !== "none") ? "omitted" : "";
    }
    /**
     * Tells whether extraction omits one tween frame's content, without reporting it.
     * @param frame Frame record.
     * @param key Bake lookup key for the frame.
     * @returns True when the frame stays unexported.
     */
    function tweenFrameOmitted(frame, key) {
        return tweenFrameOutcome(frame, key) === "omitted";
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
     * Enters and leaves a Library item so its timeline reads as saved on the disposable copy.
     * @param item Animate Library item.
     * @returns Nothing.
     */
    function refreshItem(item) {
        if (skipCopyForSourceLinks) return;
        var itemKey = "$" + item.name;
        if (enteredSymbolItems[itemKey]) return;
        doc.library.editItem(item.name);
        doc.exitEditMode();
        enteredSymbolItems[itemKey] = true;
    }
    /**
     * Extracts supported rectangles from one symbol instance.
     * @param instance Animate symbol instance.
     * @param parentFrame Parent timeline frame.
     * @param elapsedFrame Frames elapsed since this layer exposure began.
     * @param layerName Parent layer name.
     * @param parentMatrix Composed ancestor transform, or null for local coordinates.
     * @param localOnly Whether to retain symbol-local vertices.
     * @param matrixOverride Live Motion frame matrix, or undefined for the element's own matrix.
     * @param alphaOverride Live Motion frame alpha, or undefined for the element's own alpha.
     * @param parentAlpha Product of the flattened ancestors' alphas (0-100).
     * @returns Extracted shapes and diagnostics.
     */
    function readSymbol(instance, parentFrame, elapsedFrame, layerName, parentMatrix, localOnly, matrixOverride,
        alphaOverride, parentAlpha) {
        var item = instance.libraryItem;
        if (!item) {
            diag(parentFrame, layerName, "nested-symbol");
            return [];
        }
        var symbolType = instanceBehavior(instance);
        if ((symbolType !== SYMBOL_GRAPHIC && symbolType !== SYMBOL_MOVIE_CLIP) || !item.timeline) {
            diag(parentFrame, layerName, "nested-symbol");
            return [];
        }
        var ownAlpha = instanceAlpha(instance);
        if (ownAlpha === null) {
            diag(parentFrame, layerName, "color-effect");
            return [];
        }
        // A Motion span's alpha channel drives the instance alpha; the DOM percent stays stale.
        if (alphaOverride !== undefined && alphaOverride !== null) ownAlpha = alphaOverride;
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
            diag(parentFrame, layerName, "matrix");
            return [];
        }
        var symbolTimeline = item.timeline;
        var playback = symbolFrame(instance, elapsedFrame, item, symbolTimeline, movieScriptPlans);
        if (!playback) {
            diag(parentFrame, layerName, "symbol");
            return [];
        }
        var innerFrame = playback.frame;
        try {
            refreshItem(item);
            symbolTimeline = item.timeline;
            if (symbolType === SYMBOL_MOVIE_CLIP) {
                if (playback.kind) {
                    diag(parentFrame, layerName, playback.kind);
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
                if (!isMask && skipTweenFrame(frame, bakeKey(item.name, symbolLayer, innerFrame), parentFrame,
                    layerName, false)) continue;
                for (var childIndex = elements.length - 1; childIndex >= 0; childIndex--) {
                    var child = elements[childIndex];
                    if (isMask) {
                        diag(parentFrame, layerName, "mask");
                    } else if (symbolElement(child)) {
                        var childElapsed = innerFrame - Number(frame.startFrame || 0);
                        if (instanceBehavior(child) ===
                            SYMBOL_MOVIE_CLIP) {
                            var childKey = "$" + (child.libraryItem ? child.libraryItem.name : "");
                            // A hoisted clip is a stage row of its own, so this definition drops it.
                            if (hoistPlan[childKey] === true) continue;
                            diag(parentFrame, layerName, "nested-movieclip");
                        }
                        var childMotion = motionMatrices[bakeKey(item.name, symbolLayer, innerFrame)];
                        var childAlpha = motionAlphas[bakeKey(item.name, symbolLayer, innerFrame)];
                        var descendants = readSymbol(child, parentFrame, childElapsed, layerName, matrix, localOnly,
                            childMotion, childAlpha, effectiveAlpha);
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
                                    var transformed = localOnly ? [rawPoint[0], rawPoint[1]] :
                                        [matrix.a * rawPoint[0] + matrix.c * rawPoint[1] + matrix.tx,
                                            matrix.b * rawPoint[0] + matrix.d * rawPoint[1] + matrix.ty];
                                    if (rawPoint.length > 2) {
                                        for (var coordinate = 2; coordinate < rawPoint.length; coordinate += 2) {
                                            var controlX = rawPoint[coordinate];
                                            var controlY = rawPoint[coordinate + 1];
                                            transformed.push(localOnly ? controlX : matrix.a * controlX + matrix.c * controlY + matrix.tx,
                                                localOnly ? controlY : matrix.b * controlX + matrix.d * controlY + matrix.ty);
                                        }
                                    }
                                    paths[pathIndex].points[point] = transformed;
                                }
                            }
                            if (paths[0].stroke && !localOnly) {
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
                            extracted.push({ layerName: layerName, rectangle: rectangle, alpha: effectiveAlpha });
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
    /**
     * Appends the scope's E and G rows once its frames are read.
     * @param scopeKey Scope wire key.
     * @param slots Sibling slots recorded during the scope's extraction.
     */
    function emitScopeSpans(scopeKey, slots) {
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
            output.push("G|" + group.start + "|" + group.end + "|" + groupSlot + "|" + group.ease + "|" +
                [group.anchorX, group.anchorY, a.worldX, a.worldY, a.rotation, a.sx, a.sy,
                    b.worldX, b.worldY, b.rotation, b.sx, b.sy].join("|"));
        }
    }
    /**
     * Reads one wire scope (the stage or one symbol timeline) into output rows.
     * @param scopeKey Scope wire key: empty for the stage, else the Library item name.
     * @param scopeTimeline Timeline to read.
     * @param from First exported scope frame.
     * @param to Last exported scope frame.
     * @param isStage Whether the scope is the stage (absolute frames and frame-script checks).
     * @param resetTo Output length to restore before each retry.
     */
    function extractScope(scopeKey, scopeTimeline, from, to, isStage, resetTo) {
        var retries = 0;
        var extracted = false;
        var previousTimeline = null;
        scopeTimelines[scopeMapKey(scopeKey)] = scopeTimeline;
        if (!isStage) {
            previousTimeline = scopeTimeline.currentFrame;
        }
        try {
            while (!extracted) {
                output.length = resetTo;
                emittedInstances = {};
                instanceOrigins = {};
                var usedCount = usedOrder.length;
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
                        if (!fl.getDocumentDOM() || fl.getDocumentDOM().pathURI !== targetPathURI) {
                            throw new Error("The active document changed during Lottie export.");
                        }
                        scopeTimeline.currentFrame = frameIndex;
                        var shapes = [];
                        for (var layerIndex = 0; layerIndex < scopeTimeline.layers.length; layerIndex++) {
                            var layer = scopeTimeline.layers[layerIndex];
                            var layerName = String(layer.name || "Layer " + layerIndex);
                            // A hoisted clip takes its sibling slot where its ancestor layer sits in this
                            // frame, so its stacking stays inside that layer's band.
                            if (isStage) emitHoistLayerRuns(layerIndex, frameIndex, shapes);
                            var layerFrame = layer.frames[frameIndex];
                            var elements = layerFrame && layerFrame.elements && layerFrame.elements.length
                                ? layerFrame.elements
                                : null;
                            if (isStage && layerFrame && layerFrame.startFrame === frameIndex &&
                                /\S/.test(String(layerFrame.actionScript || ""))) {
                                diag(frameIndex, layerName, "frame-script");
                            }
                            var isMask = layer.layerType === "mask" || layer.layerType === "masked";
                            if (!elements) {
                                if (!isMask && layerReserves[layerIndex]) shapes.push({ skip: true });
                                continue;
                            }
                            var groupStartKey = bakeKey(scopeKey, layerIndex, frameIndex);
                            if (isMask) {
                                diag(frameIndex, layerName, "mask");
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
                            if (skipTweenFrame(layerFrame, bakeKey(scopeKey, layerIndex, frameIndex), frameIndex, layerName)) continue;
                            if (groupStarts[groupStartKey]) {
                                var grouped = groupInstanceSlot(elements, layer, from, scopeKey, layerIndex, shapes.length);
                                if (grouped) {
                                    slots[groupStartKey] = shapes.length;
                                    shapes.push(grouped);
                                } else {
                                    var groupShapes = [];
                                    for (var groupElementIndex = elements.length - 1; groupElementIndex >= 0; groupElementIndex--) {
                                        pushElement(groupShapes, elements[groupElementIndex], layerName, frameIndex,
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
                            for (var elementIndex = elements.length - 1; elementIndex >= 0; elementIndex--) {
                                pushElement(shapes, elements[elementIndex], layerName, frameIndex, layerFrame,
                                    false, scopeKey, layerIndex, elementIndex);
                            }
                        }
                        for (var shapeIndex = 0; shapeIndex < shapes.length; shapeIndex++) {
                            var entry = shapes[shapeIndex];
                            if (entry.skip || entry.instance) continue;
                            var rectangle = entry.rectangle || readRectangle(entry.shape);
                            if (rectangle.kind) {
                                diag(frameIndex, entry.layerName, rectangle.kind);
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
                                            encodeURIComponent(entry.layerName) +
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
                    emitScopeSpans(scopeKey, slots);
                    extracted = true;
                } catch (slotError) {
                    if (!slotError || (slotError.exportKind !== "group-slot" && slotError.exportKind !== "nested-slot" &&
                        slotError.exportKind !== "hoist-slot")) {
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
    function pushInstanceRow(instance, layer, frameIndex, from, to, scopeKey, layerIndex, elementIndex, slot,
        layerName) {
        if (nestedDisabled[bakeKey(scopeKey, layerIndex, from)]) return null;
        // The stage is the only scope with an empty key; a nested MovieClip stays flattened.
        var allowMovieClip = scopeKey === "";
        if (!instanceRowEligible(instance, allowMovieClip)) return null;
        var run = instanceRun(instance, layer, layerIndex, frameIndex, from, to, allowMovieClip, scopeKey);
        if (!run) return null;
        return registerInstance(run.instance, scopeKey, layerIndex, elementIndex, slot,
            run.start - run.origin, run.start - from, run.end - from + 1, layerName);
    }
    /**
     * Appends one element to the frame's sibling list, preferring an instance row.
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
    function pushElement(shapes, element, layerName, frameIndex, layerFrame, localOnly,
        scopeKey, layerIndex, elementIndex) {
        if (!symbolElement(element)) {
            if (isRawShape(element)) {
                shapes.push({ shape: element.contours ? element : element.shape, layerName: layerName,
                    layerIndex: layerIndex });
            } else {
                diag(frameIndex, layerName, elementKind(element));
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
            diag(frameIndex, layerName, "nested-movieclip");
        }
        var motionMatrix = motionMatrices[bakeKey(scopeKey, layerIndex, frameIndex)];
        var motionAlpha = motionAlphas[bakeKey(scopeKey, layerIndex, frameIndex)];
        var transformSpan = motionTransformFrames[bakeKey(scopeKey, layerIndex, frameIndex)];
        if (motionMatrix && transformSpan !== undefined) {
            var motionInfo = motionInstanceRow(element, layerFor(scopeKey, layerIndex), frameIndex, transformSpan,
                scopeKey, layerIndex, elementIndex, shapes.length, layerName);
            if (motionInfo) {
                shapes.push({ instance: motionInfo });
                return;
            }
            // The sampling pass suppressed the bake diagnostic for a fully curved span; without an
            // instance row the frame falls back to the flatten path, so report it after all.
            if (motionCurveFrameKeys[bakeKey(scopeKey, layerIndex, frameIndex)]) {
                diag(frameIndex, layerName, "tween-baked", "motion");
            }
        }
        var info = motionMatrix ? null : pushInstanceRow(element, layerFor(scopeKey, layerIndex), frameIndex,
            fromFor(scopeKey), toFor(scopeKey), scopeKey, layerIndex, elementIndex, shapes.length, layerName);
        if (info) {
            // registerInstance wrote the row; the sibling slot must still be counted.
            shapes.push({ instance: info });
            return;
        }
        var elapsedFrame = frameIndex - Number(layerFrame.startFrame || 0);
        var descendants = readSymbol(element, frameIndex, elapsedFrame, layerName, null, localOnly, motionMatrix,
            motionAlpha, 100);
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
     * Returns the layer that holds a scope layer index.
     * @param scopeKey Scope wire key.
     * @param layerIndex Zero-based scope layer index.
     * @returns Animate layer.
     */
    function layerFor(scopeKey, layerIndex) {
        return (scopeTimelines[scopeMapKey(scopeKey)] || timeline).layers[layerIndex];
    }
    /**
     * Returns the first exported frame of the scope being read.
     * @param scopeKey Scope wire key.
     * @returns First zero-based frame.
     */
    function fromFor(scopeKey) {
        var scope = scopeBounds[scopeMapKey(scopeKey)];
        return scope ? scope.from : firstFrame;
    }
    /**
     * Returns the last exported frame of the scope being read.
     * @param scopeKey Scope wire key.
     * @returns Last zero-based frame.
     */
    function toFor(scopeKey) {
        var scope = scopeBounds[scopeMapKey(scopeKey)];
        return scope ? scope.to : lastFrame;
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
     * @param elements Layer elements.
     * @param layer Layer that holds the instance.
     * @param from First exported scope frame.
     * @param scopeKey Scope wire key.
     * @param layerIndex Zero-based scope layer index.
     * @param slot Sibling slot the instance occupies.
     * @returns Sibling marker, or null when the layer must use the shape-group path.
     */
    function groupInstanceSlot(elements, layer, from, scopeKey, layerIndex, slot) {
        var name = String(layer.name || "Layer " + layerIndex);
        // The stage is the only scope with an empty key, like pushInstanceRow.
        var allowMovieClip = scopeKey === "";
        var runs = groupInstanceRuns(scopeKey, layerIndex, from);
        if (!runs) {
            if (elements.length !== 1 || !symbolElement(elements[0])) return null;
            if (nestedDisabled[bakeKey(scopeKey, layerIndex, fromFor(scopeKey))]) return null;
            if (!instanceRowEligible(elements[0], allowMovieClip)) return null;
            var movieClip = instanceBehavior(elements[0]) === SYMBOL_MOVIE_CLIP;
            var info = registerInstance(elements[0], scopeKey, layerIndex, 0, slot,
                from - instanceOrigin(layer, layerIndex, from, elements[0].libraryItem.name, movieClip), 0,
                toFor(scopeKey) - fromFor(scopeKey) + 1, name);
            return info ? { instance: info } : null;
        }
        // A committed multi-frame layer cannot fall back to a shape row: its later frames are
        // suppressed, so one flattened pose would animate with a frozen playhead. Cancel the group
        // and bake instead; the retry rolls back output, emittedInstances and usedOrder.
        if (nestedDisabled[bakeKey(scopeKey, layerIndex, fromFor(scopeKey))]) {
            throw { exportKind: "group-slot", layer: layerIndex, detail: "slot-geometry" };
        }
        var first = null;
        for (var runIndex = 0; runIndex < runs.length; runIndex++) {
            var run = runs[runIndex], runFrame = layer.frames[run.start];
            var runElement = runFrame && runFrame.elements && runFrame.elements.length === 1 &&
                symbolElement(runFrame.elements[0]) ? runFrame.elements[0] : null;
            if (!runElement || !instanceRowEligible(runElement, allowMovieClip)) {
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
                : instanceOrigin(layer, layerIndex, run.start, runElement.libraryItem.name,
                    run.symbolType === SYMBOL_MOVIE_CLIP));
            var playbackElement = runElement;
            if (run.origin !== undefined) {
                var originFrame = layer.frames[run.origin];
                var originElement = originFrame && originFrame.elements && originFrame.elements.length === 1 &&
                    originFrame.elements[0];
                playbackElement = instanceWithOriginPlayback(runElement, originElement);
            }
            var registered = registerInstance(playbackElement, scopeKey, layerIndex, 0, slot, elapsed,
                run.start - fromFor(scopeKey), run.end - fromFor(scopeKey), name);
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
     * @param scopeKey Scope wire key.
     * @param layerIndex Zero-based scope layer index.
     * @param from First exported scope frame.
     * @returns Run boundaries in absolute frames (each with the admitted target's symbol type), or
     *     null when one row covers the range.
     */
    function groupInstanceRuns(scopeKey, layerIndex, from) {
        var spans = [], storedSpans = scopeGroups[scopeMapKey(scopeKey)] || [];
        for (var spanIndex = 0; spanIndex < storedSpans.length; spanIndex++) {
            if (storedSpans[spanIndex].layer === layerIndex) spans.push(storedSpans[spanIndex]);
        }
        if (!spans.length || spans[0].multiFrame !== true) return null;
        var to = toFor(scopeKey), symbolType = String(spans[0].symbolType || "");
        // commitGroupSpans' hold checks require the same instance on every exported frame outside the
        // spans, so a MovieClip's appearance has no gap inside [from, to] and one run can cover it.
        if (symbolType === SYMBOL_MOVIE_CLIP) return [{ start: from, end: to + 1, symbolType: symbolType }];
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
     * @param frames Converted layer frames.
     * @param end Terminal keyframe.
     * @param startEl Span start element.
     * @param allowMovieClip Whether the scope may write a MovieClip row.
     * @param beforeRange Whether the span starts before the exported range.
     * @returns True when the span animates an instance row.
     */
    function instanceSpanTarget(frames, end, startEl, allowMovieClip, beforeRange) {
        if (!startEl || !symbolElement(startEl) || !instanceRowEligible(startEl, allowMovieClip)) return false;
        // A Classic tween does not change a Graphic's playback, and each tween keyframe restarts it at
        // that keyframe's own firstFrame (probe, docs/animate-quirks.md), so a multi-frame target takes
        // the row too: groupInstanceRuns writes one run per keyframe, which the wire grammar allows.
        // A MovieClip keeps playing across those keyframes, so it takes one run for the appearance.
        var endEl = frames[end].elements.length === 1 && frames[end].elements[0];
        if (!endEl || !endEl.libraryItem || endEl.libraryItem.name !== startEl.libraryItem.name) return false;
        // A span starting before the range takes the row/G path even for a compact-path target: the
        // compact E rows need both endpoints inside the exported range.
        return beforeRange || !keepsCompactPath(startEl);
    }
    /**
     * Tells whether the compact E path is the smaller output for a non-rotating instance span.
     * It is smaller only for exactly one placement of a one-frame symbol holding one unstroked
     * path, which the E row flattens into two keys. A shared or nested symbol shares one precomp
     * instead of costing its flattened path per frame.
     * @param element Span endpoint instance.
     * @returns True when the span keeps the compact E path.
     */
    function keepsCompactPath(element) {
        var item = element.libraryItem;
        if (!item || !item.timeline || item.timeline.frameCount !== 1) return false;
        // Content first: it is one frame, while the placement count walks every exported timeline.
        return compactSymbolContent(item) && instancePlacementCount(item.name) === 1;
    }
    /**
     * Counts the instances that place one Library item in the exported scopes.
     * shortcut: reads the stage and the planned symbol definitions, so a placement inside an item
     * that is not exported is not counted; that undercount keeps the compact path and never drops
     * content, so it needs no diagnostic. Only frames the export writes count, and a layer counts
     * its widest frame, so a held or tweened placement counts once.
     * @param itemName Library item name.
     * @returns Number of placements.
     */
    function instancePlacementCount(itemName) {
        var key = "$" + itemName;
        if (instancePlacements[key] !== undefined) return instancePlacements[key];
        var timelines = [timeline], fromFrames = [firstFrame], toFrames = [lastFrame], total = 0;
        for (var plannedIndex = 0; plannedIndex < plannedOrder.length; plannedIndex++) {
            var plannedEntry = plannedOrder[plannedIndex];
            var plannedItem = libraryItemByName(plannedEntry.name) || plannedEntry.item;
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
        return !!rectangle && !rectangle.kind && !rectangle.skip && !rectangle.paths && !rectangle.stroke;
    }
    /**
     * Tells whether an item's content is the one unstroked path the compact E row can flatten.
     * @param item Animate Library item with a one-frame timeline.
     * @returns True for a single unstroked path and nothing else.
     */
    function compactSymbolContent(item) {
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
    /**
     * Finds a Library item by name in the active document.
     * @param name Library item name.
     * @returns The current document's item, or null when it is unavailable.
     */
    function libraryItemByName(name) {
        var items = doc.library && doc.library.items ? doc.library.items : null;
        if (!items) return null;
        for (var itemIndex = 0; itemIndex < items.length; itemIndex++) {
            if (items[itemIndex] && items[itemIndex].name === name) return items[itemIndex];
        }
        return null;
    }
    // Hoisted nested MovieClips: which clip items may become stage rows, their visible runs per stage
    // layer, and the continuous appearance each run continues from.
    var clipReach = {}, hoistPlan = {}, hoistRuns = [], hoistLayerRuns = {}, hoistRecordCache = {};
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
     * Records where each Library item reachable from the stage is placed, so one shared definition is
     * hoisted only when every placement allows it.
     * @param instance Animate symbol instance.
     * @param underMovie Whether an ancestor instance is a MovieClip.
     * @param seen Reached (item, ancestor kind) pairs already walked.
     */
    function collectClipReach(instance, underMovie, seen) {
        if (!instance || !symbolElement(instance)) return;
        var item = instance.libraryItem;
        if (!item || !item.timeline) return;
        var key = "$" + item.name;
        var reach = clipReach[key] ||
            (clipReach[key] = { graphic: false, movie: false, omitted: false, item: item });
        if (underMovie) reach.movie = true;
        else reach.graphic = true;
        // A color effect omits the whole subtree, so a clip below one must not also render as a row.
        if (instance.colorMode && instance.colorMode !== "none") {
            reach.omitted = true;
            return;
        }
        var visit = key + (underMovie ? "|m" : "|g");
        if (seen[visit]) return;
        seen[visit] = true;
        var symbolTimeline = item.timeline;
        var childUnderMovie = underMovie || instanceBehavior(instance) === SYMBOL_MOVIE_CLIP;
        for (var layerIndex = 0; layerIndex < symbolTimeline.layers.length; layerIndex++) {
            var layer = symbolTimeline.layers[layerIndex];
            if (layer.layerType === "mask" || layer.layerType === "masked") continue;
            for (var frameIndex = 0; frameIndex < symbolTimeline.frameCount; frameIndex++) {
                var frame = layer.frames[frameIndex];
                var elements = frame && frame.elements ? frame.elements : [];
                for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                    collectClipReach(elements[elementIndex], childUnderMovie, seen);
                }
            }
        }
    }
    /**
     * Decides which nested MovieClips may become stage rows: every placement below Graphics only, no
     * omitted placement, and a supported item. Others stay flattened and are diagnosed where read.
     */
    function decideHoistedClips() {
        var seen = {};
        for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
            var layer = timeline.layers[layerIndex];
            if (layer.layerType === "mask" || layer.layerType === "masked") continue;
            for (var frameIndex = firstFrame; frameIndex <= lastFrame && frameIndex < layer.frames.length; frameIndex++) {
                var frame = layer.frames[frameIndex];
                var elements = frame && frame.elements ? frame.elements : [];
                for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                    collectClipReach(elements[elementIndex], false, seen);
                }
            }
        }
        for (var key in clipReach) {
            var reach = clipReach[key];
            if (!reach.graphic || reach.movie || reach.omitted) continue;
            // The copy's item is the baked one when it exists; the walked item is the same name otherwise.
            var item = libraryItemByName(key.slice(1)) || reach.item;
            if (!item || String(item.itemType) !== SYMBOL_MOVIE_CLIP || !symbolEligible(item)) continue;
            hoistPlan[key] = true;
        }
    }
    /**
     * Walks one stage instance's nested content and records hoist candidates on one stage frame.
     * @param instance Animate symbol instance.
     * @param parentMatrix Composed ancestor matrix, or null.
     * @param elapsed Frames since this instance's exposure began.
     * @param path Placement path below the stage layer.
     * @param layerIndex Stage layer holding the outermost instance.
     * @param layerName Stage layer name.
     * @param records Candidate records for this stage frame.
     * @param matrixOverride Sampled Motion matrix for this instance, or undefined for its own matrix.
     */
    function collectHoistFrame(instance, parentMatrix, elapsed, path, layerIndex, layerName, records, matrixOverride) {
        var item = instance && instance.libraryItem;
        if (!item || !item.timeline || !symbolElement(instance)) return;
        var symbolType = instanceBehavior(instance);
        if (symbolType !== SYMBOL_GRAPHIC && symbolType !== SYMBOL_MOVIE_CLIP) return;
        if (instance.colorMode && instance.colorMode !== "none") return;
        // A Motion frame's own matrix read stays stale; the sampler's per-frame matrix is authoritative.
        var matrix = composeInstanceMatrix(parentMatrix, matrixOverride || instance.matrix);
        if (!matrix) return;
        // Reading a definition's own frames must see the saved (or baked) timeline, like extraction does.
        refreshItem(item);
        var symbolTimeline = item.timeline;
        var playback = symbolFrame(instance, elapsed, item, symbolTimeline, movieScriptPlans);
        if (!playback) return;
        var innerFrame = playback.frame;
        for (var innerLayerIndex = 0; innerLayerIndex < symbolTimeline.layers.length; innerLayerIndex++) {
            var innerLayer = symbolTimeline.layers[innerLayerIndex];
            if (innerLayer.layerType === "mask" || innerLayer.layerType === "masked") continue;
            var frame = innerLayer.frames[innerFrame];
            // A frame whose tween extraction omits cannot be hoisted either; its content is not exported.
            if (frame && tweenFrameOmitted(frame, bakeKey(item.name, innerLayerIndex, innerFrame))) continue;
            var elements = frame && frame.elements ? frame.elements : [];
            var frameStart = Number((frame && frame.startFrame) || 0);
            // A Motion span's target matrix comes from the sampler; its element matrix stays stale.
            var childMotion = motionMatrices[bakeKey(item.name, innerLayerIndex, innerFrame)];
            // Reverse order keeps the front element first, so its hoisted row takes the lower slot.
            for (var elementIndex = elements.length - 1; elementIndex >= 0; elementIndex--) {
                var child = elements[elementIndex];
                if (!child || !symbolElement(child) || !child.libraryItem) continue;
                var childType = instanceBehavior(child);
                // The ancestor item joins the path: a keyframe that swaps it starts a new path, so the
                // hoisted clip's appearance (and playhead) does not continue across the swap.
                var childPath = path + "/" + wireName(item.name) + ":" + innerLayerIndex + ":" + elementIndex;
                if (childType === SYMBOL_MOVIE_CLIP) {
                    if (hoistPlan["$" + child.libraryItem.name] !== true) continue;
                    records.push({
                        path: layerIndex + "|" + childPath,
                        itemName: child.libraryItem.name,
                        item: child.libraryItem,
                        name: String(child.name || child.libraryItem.name),
                        matrix: composeInstanceMatrix(matrix, childMotion || child.matrix),
                        layerIndex: layerIndex,
                        layerName: layerName
                    });
                } else if (childType === SYMBOL_GRAPHIC) {
                    collectHoistFrame(child, matrix, innerFrame - frameStart, childPath, layerIndex, layerName,
                        records, childMotion);
                }
            }
        }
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
     * Lists the hoist paths visible on one stage frame, front to back.
     * Results are cached for the one hoist pass (rule 10): a range that starts inside an appearance
     * walks backwards over the same frames and must not repeat the whole stage walk for every path.
     * @param frameIndex Zero-based stage frame.
     * @returns Hoist records in frame order.
     */
    function hoistFrameRecords(frameIndex) {
        if (hoistRecordCache[frameIndex]) return hoistRecordCache[frameIndex];
        timeline.currentFrame = frameIndex;
        var records = [];
        for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
            var layer = timeline.layers[layerIndex];
            if (layer.layerType === "mask" || layer.layerType === "masked") continue;
            var frame = layer.frames[frameIndex];
            // A stage frame whose tween is omitted cannot host a hoisted clip's ancestor content.
            if (frame && tweenFrameOmitted(frame, bakeKey("", layerIndex, frameIndex))) continue;
            var elements = frame && frame.elements ? frame.elements : [];
            for (var elementIndex = elements.length - 1; elementIndex >= 0; elementIndex--) {
                var element = elements[elementIndex];
                if (!element || !symbolElement(element) || !element.libraryItem) continue;
                // A stage MovieClip's children have a MovieClip ancestor, so they never hoist.
                var symbolType = instanceBehavior(element);
                if (symbolType !== SYMBOL_GRAPHIC) continue;
                // A Motion span on the stage element keeps its own matrix read stale; use the sampler.
                collectHoistFrame(element, null, frameIndex - Number(frame.startFrame || 0),
                    layerIndex + "|" + elementIndex, layerIndex, String(layer.name || "Layer " + layerIndex), records,
                    motionMatrices[bakeKey("", layerIndex, frameIndex)]);
            }
        }
        hoistRecordCache[frameIndex] = records;
        return records;
    }
    /**
     * Finds the first frame of a hoist path's continuous appearance, walking back past the range start.
     * ADR 0008: a range that starts inside an appearance counts the playhead from that appearance's
     * first visible frame, which can lie before the range; a frame without the path or with another
     * hoisted item ends it.
     * @param path Hoist path key.
     * @param itemName Hoisted clip's Library item name.
     * @param frameIndex First exported frame the path is visible on.
     * @returns Zero-based first frame of the continuous appearance.
     */
    function hoistAppearStart(path, itemName, frameIndex) {
        var appear = frameIndex;
        while (appear > 0) {
            var records = hoistFrameRecords(appear - 1);
            var found = false;
            for (var recordIndex = 0; recordIndex < records.length; recordIndex++) {
                if (records[recordIndex].path === path && records[recordIndex].itemName === itemName) {
                    found = true;
                    break;
                }
            }
            if (!found) break;
            appear--;
        }
        return appear;
    }
    /**
     * Collects the hoisted clips' visible runs over the exported stage frames.
     * @param from First exported stage frame.
     * @param to Last exported stage frame.
     */
    function collectHoistRuns(from, to) {
        // Nothing to hoist: skip the whole walk.
        var hasPlan = false;
        for (var planKey in hoistPlan) {
            hasPlan = true;
            break;
        }
        if (!hasPlan) return;
        var perPath = {}, layerPathOrder = {}, veto = {}, pathSerial = 0;
        for (var frameIndex = from; frameIndex <= to; frameIndex++) {
            var records = hoistFrameRecords(frameIndex);
            for (var recordIndex = 0; recordIndex < records.length; recordIndex++) {
                var record = records[recordIndex];
                // The hoisted item joins the path key: one slot can hold a different clip on later
                // frames, and that clip's appearance must not inherit the previous one's playhead.
                var pathKey = record.path + "|" + record.itemName;
                var entry = perPath[pathKey];
                if (!entry) {
                    entry = perPath[pathKey] = {
                        record: record,
                        frames: [],
                        appear: hoistAppearStart(record.path, record.itemName, frameIndex),
                        serial: pathSerial++
                    };
                    // Keep the stacking order the frame that introduces the path shows: insert it before
                    // the first already-known path of the same layer that sits behind it here. Records
                    // arrive front to back, so a path first seen later can still land in front.
                    var layerOrder = layerPathOrder[record.layerIndex] ||
                        (layerPathOrder[record.layerIndex] = []);
                    var insertAt = layerOrder.length;
                    for (var laterIndex = recordIndex + 1; laterIndex < records.length; laterIndex++) {
                        var laterRecord = records[laterIndex];
                        if (laterRecord.layerIndex !== record.layerIndex) continue;
                        var laterOrder = -1;
                        for (var scanIndex = 0; scanIndex < layerOrder.length; scanIndex++) {
                            if (layerOrder[scanIndex].record.path === laterRecord.path &&
                                layerOrder[scanIndex].record.itemName === laterRecord.itemName) {
                                laterOrder = scanIndex;
                                break;
                            }
                        }
                        if (laterOrder >= 0) {
                            insertAt = laterOrder;
                            break;
                        }
                    }
                    layerOrder.splice(insertAt, 0, entry);
                }
                // A row needs a usable layer transform and a planned definition; otherwise the clip must
                // keep rendering through the flatten, so it is vetoed instead of silently disappearing.
                if (!instanceMatrixOk(record.matrix) || !plannedSymbols["$" + record.itemName]) {
                    veto["$" + record.itemName] = true;
                }
                // The playhead counts from the first frame of a continuous appearance, not from the run:
                // a run split by an ancestor move continues it, a reappearance restarts it.
                if (entry.frames.length && frameIndex !== entry.frames[entry.frames.length - 1].frame + 1) {
                    entry.appear = frameIndex;
                }
                entry.frames.push({ frame: frameIndex, matrix: record.matrix, appear: entry.appear });
            }
        }
        // A clip that cannot take a row on any visible frame stays flattened everywhere.
        for (var vetoKey in veto) delete hoistPlan[vetoKey];
        for (var orderLayer = 0; orderLayer < timeline.layers.length; orderLayer++) {
            var layerOrder = layerPathOrder[orderLayer];
            if (!layerOrder) continue;
            for (var orderIndex = 0; orderIndex < layerOrder.length; orderIndex++) {
                var pathEntry = layerOrder[orderIndex];
                if (hoistPlan["$" + pathEntry.record.itemName] !== true) continue;
                var frames = pathEntry.frames, startIndex = 0;
                for (var runIndex = 1; runIndex <= frames.length; runIndex++) {
                    var current = runIndex < frames.length ? frames[runIndex] : null;
                    if (current && current.frame === frames[runIndex - 1].frame + 1 &&
                        sameHoistMatrix(frames[startIndex].matrix, current.matrix)) {
                        continue;
                    }
                    var runStart = frames[startIndex].frame;
                    hoistRuns.push({
                        itemName: pathEntry.record.itemName,
                        item: pathEntry.record.item,
                        name: pathEntry.record.name,
                        layerIndex: pathEntry.record.layerIndex,
                        layerName: pathEntry.record.layerName,
                        matrix: frames[startIndex].matrix,
                        start: runStart,
                        end: frames[runIndex - 1].frame,
                        elapsed: runStart - frames[startIndex].appear,
                        pathIndex: pathEntry.serial
                    });
                    var layerRuns = hoistLayerRuns[pathEntry.record.layerIndex] ||
                        (hoistLayerRuns[pathEntry.record.layerIndex] = []);
                    layerRuns.push(hoistRuns.length - 1);
                    startIndex = runIndex;
                }
            }
        }
        timeline.currentFrame = from;
    }
    /**
     * Writes one hoisted clip row at the sibling slot it occupies in the stage's stacking order.
     * @param run Hoisted run record.
     * @param slot Stage sibling slot for this frame.
     * @returns Instance record, or null when the row cannot be written.
     */
    function emitHoistRun(run, slot) {
        var item = libraryItemByName(run.itemName) || run.item;
        if (!item) return null;
        try {
            return registerInstance({
                libraryItem: item,
                symbolType: SYMBOL_MOVIE_CLIP,
                name: run.name,
                matrix: run.matrix
            }, "", run.layerIndex, 100000 + run.pathIndex, slot, run.elapsed, run.start - firstFrame,
            run.end - firstFrame + 1, run.layerName);
        } catch (error) {
            if (!error || error.exportKind !== "nested-slot") throw error;
            // The ancestor's stacking moved between frames: drop this clip back to the flatten path.
            delete hoistPlan["$" + run.itemName];
            throw { exportKind: "hoist-slot", layer: run.layerIndex, detail: "hoist-slot" };
        }
    }
    /**
     * Appends one hoisted clip's row or a slot placeholder for every stage frame of its layer, so the
     * clip occupies a stable sibling slot inside its ancestor layer's stacking band.
     * @param layerIndex Stage layer holding the ancestor.
     * @param frameIndex Stage frame being read.
     * @param shapes Frame sibling list.
     */
    function emitHoistLayerRuns(layerIndex, frameIndex, shapes) {
        var runs = hoistLayerRuns[layerIndex];
        if (!runs) return;
        for (var index = 0; index < runs.length; index++) {
            var run = hoistRuns[runs[index]];
            if (hoistPlan["$" + run.itemName] !== true) continue;
            var info = frameIndex >= run.start && frameIndex <= run.end ? emitHoistRun(run, shapes.length) : null;
            shapes.push(info ? { instance: info } : { skip: true });
        }
    }
    var scopeBounds = {};
    var scopeTimelines = {};
    try {
        // Nested MovieClips below Graphic-only ancestors become stage rows: decide which items qualify,
        // then collect their visible runs before the stage pass writes the rows.
        decideHoistedClips();
        collectHoistRuns(firstFrame, lastFrame);
        // Stage rows first; the A sections follow once the stage pass finished.
        scopeBounds[scopeMapKey("")] = { from: firstFrame, to: lastFrame };
        extractScope("", timeline, firstFrame, lastFrame, true, metaRowCount);
        for (var usedIndex = 0; usedIndex < usedOrder.length; usedIndex++) {
            var symbolEntry = usedOrder[usedIndex];
            var headerIndex = output.length;
            // The copy's library item is the baked one; the planning entry may still name the original.
            var currentItem = libraryItemByName(symbolEntry.name) || symbolEntry.item;
            refreshItem(currentItem);
            var symbolTimeline = currentItem.timeline;
            // Field order is defined by server/src/tools/lottie/protocol.ts.
            var viewportOffset = symbolViewportOffset(currentItem);
            output.push("A|" + wireName(symbolEntry.name) + "|" + wireName(symbolEntry.name) + "|" +
                symbolEntry.frames + "|" + viewportOffset.x + "|" + viewportOffset.y);
            scopeBounds[scopeMapKey(symbolEntry.name)] = { from: 0, to: symbolEntry.frames - 1 };
            extractScope(symbolEntry.name, symbolTimeline, 0, symbolEntry.frames - 1, false, headerIndex + 1);
        }
        // The JSFL runner JSON-parses every result, so the line protocol travels as one JSON string.
        return serialize(output.join("\n"));
    } finally {
        timeline.currentFrame = oldFrame;
        cleanupCopy();
    }
})()
