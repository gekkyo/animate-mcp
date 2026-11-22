// @requires shared/export-common, lottie/contours, lottie/tween-group, lottie/movie-script
(function () {
    var doc = fl.getDocumentDOM();
    if (!doc) {
        throw new Error("No active Animate document.");
    }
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
    var scopeEase = {}, scopeGroups = {};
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
        var symbolType = String(instance.symbolType || item.itemType);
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
        var playback = movieScriptFrame(item.timeline, elapsed, "$" + item.name, scriptPlans);
        return playback.kind ? { frame: elapsed % length, kind: playback.kind } : playback;
    }
    /**
     * Checks whether a frame is a span the disposable copy can bake (Classic or Shape; Motion is never baked).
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
        var symbolType = String(instance.symbolType || item.itemType);
        if ((symbolType !== SYMBOL_GRAPHIC && symbolType !== SYMBOL_MOVIE_CLIP) || !item.timeline ||
            (instance.colorMode && instance.colorMode !== "none")) return false;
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
        var symbolType = String(instance.symbolType || (item && item.itemType));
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
        if (Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) <= 0.0001) return false;
        var magnitude = Math.max(1, Math.abs(matrix.a), Math.abs(matrix.b), Math.abs(matrix.c), Math.abs(matrix.d));
        return Math.abs(matrix.a * matrix.c + matrix.b * matrix.d) <= 0.000001 * magnitude * magnitude;
    }
    /**
     * Compares two instance rows so one static pose can become one instance row.
     * @param left First Animate symbol instance.
     * @param right Second Animate symbol instance.
     * @returns True when both place the same item with the same transform and playback.
     */
    function sameInstance(left, right) {
        if (!left.libraryItem || !right.libraryItem || left.libraryItem.name !== right.libraryItem.name) return false;
        if (String(left.symbolType) !== String(right.symbolType)) return false;
        // Animate reports a MovieClip's current inner frame as firstFrame, so it changes every frame
        // and must not split one run; a MovieClip's playback settings are its own timeline instead.
        var symbolType = String(left.symbolType || left.libraryItem.itemType);
        if (symbolType !== SYMBOL_MOVIE_CLIP) {
            if (String(left.loop) !== String(right.loop)) return false;
            if (Number(left.firstFrame) !== Number(right.firstFrame)) return false;
        }
        var leftMatrix = left.matrix, rightMatrix = right.matrix;
        if (!leftMatrix || !rightMatrix) return false;
        var names = ["a", "b", "c", "d", "tx", "ty"];
        for (var nameIndex = 0; nameIndex < names.length; nameIndex++) {
            if (Math.abs(Number(leftMatrix[names[nameIndex]]) - Number(rightMatrix[names[nameIndex]])) > 0.000001) {
                return false;
            }
        }
        return true;
    }
    /**
     * Reads the contiguous frames around one slot where the same instance holds.
     * @param instance Instance on the current frame.
     * @param layer Scope layer that holds it.
     * @param frameIndex Current zero-based scope frame.
     * @param from First exported scope frame.
     * @param to Last exported scope frame.
     * @param allowMovieClip Whether the scope may write a MovieClip row.
     * @returns The run's instance, frame ends and playback origin, or null when the layer stays baked.
     */
    function instanceRun(instance, layer, frameIndex, from, to, allowMovieClip) {
        var itemName = instance.libraryItem ? instance.libraryItem.name : "";
        var symbolType = String(instance.symbolType || (instance.libraryItem && instance.libraryItem.itemType));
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
            if ((probeFrame.tweenType && probeFrame.tweenType !== "none") || probeElements.length !== 1 ||
                !instanceRowEligible(probeElements[0], allowMovieClip)) return null;
        }
        /**
         * Reads the slot on one frame when it holds the same item.
         * @param index Zero-based scope frame.
         * @returns The frame's instance, or null when the slot is not a static symbol element.
         */
        function readSlot(index) {
            if (index < from || index > to) return null;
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
        // where the item first appears without a gap; a Graphic counts from its keyframe start.
        var origin = start;
        if (movieClip) {
            while (origin > from && readSlot(origin - 1)) origin--;
        } else {
            origin = Number(layer.frames[start].startFrame || 0);
        }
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
     * A tween on the target still bakes: the group paths only accept a MovieClip-free Graphic.
     * @param instance Animate symbol instance.
     * @param allowMovieClip Whether the scope may write a MovieClip row.
     * @returns True for a planned Graphic (or allowed MovieClip) with a wire matrix and playback.
     */
    function instanceRowEligible(instance, allowMovieClip) {
        var item = instance.libraryItem;
        if (!item || !item.timeline) return false;
        var symbolType = String(instance.symbolType || item.itemType);
        if (symbolType !== SYMBOL_GRAPHIC && !(allowMovieClip && symbolType === SYMBOL_MOVIE_CLIP)) return false;
        if (instance.colorMode && instance.colorMode !== "none") return false;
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
            matrix.c + "|" + matrix.d + "|" + matrix.tx + "|" + matrix.ty +
            (playheads ? "|" + playheads.join(",") : ""));
        // A swapped layer item starts its own run with its own visible range; the two runs never share
        // a frame, so both keep the layer's stacking index. Giving the second run a free index instead
        // would land it on another layer's contour slot, which the converter refuses.
        emittedInstances[key] = { slot: slot };
        return emittedInstances[key];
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
                    var childItem = element.libraryItem;
                    var childType = String(element.symbolType || childItem.itemType);
                    // A Graphic keeps one shared definition; any other symbol (including a nested
                    // MovieClip, which must not follow the parent's time remap) flattens.
                    if (planChildren && childType === SYMBOL_GRAPHIC && symbolEligible(childItem)) {
                        planSymbol(childItem, childAncestors);
                    } else {
                        scanItem(childItem, childAncestors, false);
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
                    var symbolType = String(element.symbolType || element.libraryItem.itemType);
                    if (symbolType !== SYMBOL_GRAPHIC && symbolType !== SYMBOL_MOVIE_CLIP) continue;
                    planSymbol(element.libraryItem, {});
                }
            }
        }
    }
    planStageSymbols(timeline, firstFrame, lastFrame);
    var hasTween = hasTweenInRange(timeline, firstFrame, lastFrame) || plannedTween;
    // A temp copy can lose relative AS3 dependencies; a sibling copy can lose sound source links.
    var skipCopyForSourceLinks = hasTween && originalPathURI && (doc.docClass || doc.as3SourcePath);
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
        var easeSpans = scopeEase[mapKey] || (scopeEase[mapKey] = []);
        var groupSpans = scopeGroups[mapKey] || (scopeGroups[mapKey] = []);
        groupState.groupSpans = groupSpans;
        groupState.groupSlots = groupSlots[mapKey] || (groupSlots[mapKey] = {});
        for (var spanLayer = 0; spanLayer < spanTimeline.layers.length; spanLayer++) {
            var spanLayerInfo = spanTimeline.layers[spanLayer];
            if (spanLayerInfo.layerType === "mask" || spanLayerInfo.layerType === "masked") continue;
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
                if (result === "classic" && (customEase || typeof ease === "number") &&
                    spanStart >= from && spanIndex - spanStart > 1) {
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
                    // Saved-copy probe: auto turns by the shortest signed endpoint delta;
                    // clockwise and counter-clockwise add whole signed turns on top of the
                    // positive-modulo endpoint delta (CW 0->30 x2 is +750, CCW is -1050).
                    var rawTimes = spanFrame.motionTweenRotateTimes;
                    // unverified: an undefined/null turn count was never observed in real Animate
                    // (an unset count read back auto/0), so this default assumes zero turns.
                    var turns = rawTimes === undefined || rawTimes === null ? 0 : Number(rawTimes);
                    var turnsValid = isFinite(turns) && turns >= 0 && Math.floor(turns) === turns;
                    var rotateMode = spanFrame.motionTweenRotate;
                    var knownMode = rotateMode === "auto" || rotateMode === "clockwise" || rotateMode === "counter-clockwise";
                    var eligible = knownMode && turnsValid && (rotateMode !== "auto" || turns === 0);
                    var total = null;
                    // shortcut: a whole turn count large enough to lose float precision in the fit
                    // (probed: 65535 turns) exceeds tolerance and bakes; an exact modular fit needs a probe.
                    if (eligible && endpoints) {
                        total = rotateMode === "auto" ? positiveModulo(rawDelta + 180) - 180
                            : rotateMode === "clockwise" ? positiveModulo(rawDelta) + 360 * turns
                                : -positiveModulo(-rawDelta) - 360 * turns;
                    }
                    // Metadata this exporter cannot honour only costs a span the compact E row when its
                    // endpoints actually rotate; a translate/scale-only span takes the decisions below.
                    if (endpoints && !eligible && Math.abs(rawDelta) > 0.001) result = "rotation-mode";
                    else if (total !== null && Math.abs(total) > 0.001) {
                        result = addGroupSpan(layerGroups, spanLayerInfo.frames, spanLayer, spanStart, spanIndex,
                            ease, customEase, total, false, startEl);
                    } else if (instanceSpanTarget(spanLayerInfo.frames, spanIndex, startEl)) {
                        // A non-rotating span on a nested Graphic keeps one shared precomp instead of
                        // flattening the target per frame; the compact E path stays only for the single
                        // E-compactable placement (see keepsCompactPath).
                        result = addGroupSpan(layerGroups, spanLayerInfo.frames, spanLayer, spanStart, spanIndex,
                            ease, customEase, 0, true, startEl);
                    } else if (spanIndex <= to) {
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
        } catch (copyError) {
            try {
                cleanupCopy();
            } catch (cleanupError) {
                // Preserve the failure that prevented copy setup.
            }
            throw copyError;
        }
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
     * @returns True if the tween could not be exported.
     */
    function skipTweenFrame(frame, key, frameIndex, layerName) {
        var result = bakeResults[key];
        if (result && typeof result === "object") {
            diag(frameIndex, layerName, "tween-baked", result.detail ? result.reason + ";" + result.detail : result.reason);
            return false;
        }
        if (result === "group") return false;
        // Some reasons carry a layer-scoped ";detail" suffix (e.g. classic;group=hold:gap@6, one-based).
        var token = typeof result === "string" ? result.split(";")[0] : result;
        if (token === "classic" || token === "shape" || token === "unsupported-ease" ||
            token === "ease-out-of-tolerance" || token === "rotation-mode" ||
            token === "skew" || token === "group-out-of-tolerance") {
            diag(frameIndex, layerName, "tween-baked", result);
        } else if (result || (frame.tweenType && frame.tweenType !== "none")) {
            // Motion conversion left property keys and a stale matrix in the Animate probe.
            diag(frameIndex, layerName, "tween", result || (frame.tweenType === "motion object" ? "motion-not-supported" : ""));
            return true;
        }
        return false;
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
     * @returns Extracted shapes and diagnostics.
     */
    function readSymbol(instance, parentFrame, elapsedFrame, layerName, parentMatrix, localOnly) {
        var item = instance.libraryItem;
        if (!item) {
            diag(parentFrame, layerName, "nested-symbol");
            return [];
        }
        var symbolType = String(instance.symbolType || item.itemType);
        if ((symbolType !== SYMBOL_GRAPHIC && symbolType !== SYMBOL_MOVIE_CLIP) || !item.timeline) {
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
                if (!isMask && skipTweenFrame(frame, bakeKey(item.name, symbolLayer, innerFrame), parentFrame, layerName)) continue;
                for (var childIndex = elements.length - 1; childIndex >= 0; childIndex--) {
                    var child = elements[childIndex];
                    if (isMask) {
                        diag(parentFrame, layerName, "mask");
                    } else if (symbolElement(child)) {
                        var childElapsed = innerFrame - Number(frame.startFrame || 0);
                        var descendants = readSymbol(child, parentFrame, childElapsed, layerName, matrix, localOnly);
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
    /**
     * Appends the scope's E and G rows once its frames are read.
     * @param scopeKey Scope wire key.
     * @param slots Sibling slots recorded during the scope's extraction.
     */
    function emitScopeSpans(scopeKey, slots) {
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
                var usedCount = usedOrder.length;
                var slots = {};
                scopeSlots[scopeMapKey(scopeKey)] = slots;
                groupSlots[scopeMapKey(scopeKey)] = {};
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
                        }
                    }
                    emitScopeSpans(scopeKey, slots);
                    extracted = true;
                } catch (slotError) {
                    if (!slotError || (slotError.exportKind !== "group-slot" && slotError.exportKind !== "nested-slot")) {
                        throw slotError;
                    }
                    retries++;
                    if (retries > scopeTimeline.layers.length) {
                        throw new Error("Lottie export could not bake a grouped layer after " + retries +
                            " slot retries (layer " + (slotError.layer + 1) + ", " + slotError.detail +
                            "); the slot did not stabilize.");
                    }
                    if (slotError.exportKind === "group-slot") {
                        cancelGroupLayer(groupState, scopeKey, slotError.layer, slotError.detail, from, to);
                    } else {
                        nestedDisabled[bakeKey(scopeKey, slotError.layer, from)] = true;
                    }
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
        var run = instanceRun(instance, layer, frameIndex, from, to, allowMovieClip);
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
                shapes.push({ shape: element.contours ? element : element.shape, layerName: layerName });
            } else {
                diag(frameIndex, layerName, elementKind(element));
            }
            return;
        }
        var info = pushInstanceRow(element, layerFor(scopeKey, layerIndex), frameIndex, fromFor(scopeKey),
            toFor(scopeKey), scopeKey, layerIndex, elementIndex, shapes.length, layerName);
        if (info) {
            // registerInstance wrote the row; the sibling slot must still be counted.
            shapes.push({ instance: info });
            return;
        }
        var elapsedFrame = frameIndex - Number(layerFrame.startFrame || 0);
        var descendants = readSymbol(element, frameIndex, elapsedFrame, layerName, null, localOnly);
        var slot = shapes.length;
        for (var descendantIndex = 0; descendantIndex < descendants.length; descendantIndex++) {
            shapes.push({ instance: null, layerName: descendants[descendantIndex].layerName,
                rectangle: descendants[descendantIndex].rectangle });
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
     * Reads a grouped layer's single instance as an instance row.
     * @param elements Layer elements.
     * @param layer Layer that holds the instance.
     * @param from First exported scope frame.
     * @param scopeKey Scope wire key.
     * @param layerIndex Zero-based scope layer index.
     * @param slot Sibling slot the instance occupies.
     * @returns Sibling marker, or null when the layer must use the shape-group path.
     */
    function groupInstanceSlot(elements, layer, from, scopeKey, layerIndex, slot) {
        if (elements.length !== 1 || !symbolElement(elements[0])) return null;
        if (nestedDisabled[bakeKey(scopeKey, layerIndex, fromFor(scopeKey))]) return null;
        if (!instanceRowEligible(elements[0], false)) return null;
        var info = registerInstance(elements[0], scopeKey, layerIndex, 0, slot,
            from - Number(layer.frames[from].startFrame || 0), 0,
            toFor(scopeKey) - fromFor(scopeKey) + 1, String(layer.name || "Layer " + layerIndex));
        return info ? { instance: info } : null;
    }
    /**
     * Tells whether a non-rotating span animates its target's instance row.
     * A nested Graphic shares one precomp with a G span; the compact E path stays only for the
     * single E-compactable placement, whose flattened path is smaller than an instance row.
     * @param frames Converted layer frames.
     * @param end Terminal keyframe.
     * @param startEl Span start element.
     * @returns True when the span animates an instance row.
     */
    function instanceSpanTarget(frames, end, startEl) {
        if (!startEl || !symbolElement(startEl) || !instanceRowEligible(startEl, false)) return false;
        // Animate restarts a Classic-tweened Graphic from each keyframe's firstFrame, which a precomp
        // playhead cannot do, so a multi-frame target bakes instead of taking the instance row.
        if (startEl.libraryItem.timeline.frameCount !== 1) return false;
        var endEl = frames[end].elements.length === 1 && frames[end].elements[0];
        if (!endEl || !endEl.libraryItem || endEl.libraryItem.name !== startEl.libraryItem.name) return false;
        return !keepsCompactPath(startEl);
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
    var scopeBounds = {};
    var scopeTimelines = {};
    try {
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
