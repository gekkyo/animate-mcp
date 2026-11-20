// @requires shared/export-common, lottie/contours, lottie/movie-script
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
    // Library item names ("$name" keys) that own a tween frame reachable from the exported range.
    var tweenItems = {};
    // Tween conversion outcomes keyed by "$scope|layer|frame".
    var bakeResults = {};
    var easeSpans = [], groupSpans = [], groupStarts = {}, groupSuppress = {}, groupSlotCounts = {}, stageSlots = {};
    var GROUP_POSITION_TOLERANCE = 0.5, GROUP_SCALE_TOLERANCE = 0.01, GROUP_ROTATION_TOLERANCE = 1;
    /**
     * Reads the transform of a sole, static symbol on an axis-aligned Classic span.
     * @param frame Converted or endpoint frame.
     * @returns Matrix or null when the span cannot use compact keys.
     */
    function easeMatrix(frame) {
        var el = frame.elements.length === 1 && frame.elements[0];
        var item = el && el.libraryItem;
        var m = item && item.timeline && item.timeline.frameCount === 1 && el.matrix;
        return m && m.a > 0 && m.d > 0 && m.b === 0 && m.c === 0 ? m : null;
    }
    /**
     * Checks the proposed ease against the converted copy, including hidden rotation/skew.
     * @param frames Layer frames.
     * @param start First span frame.
     * @param end Terminal keyframe.
     * @param ease Numeric Classic ease.
     * @param customEase Whether the span uses unsupported ease settings.
     * @returns Fallback reason or null for a compact candidate.
     */
    function easeFallback(frames, start, end, ease, customEase) {
        var first = easeMatrix(frames[start]), last = easeMatrix(frames[end]);
        if (!first || !last) return "classic";
        var fallback = customEase || !isFinite(ease) || Math.abs(ease) > 100 ? "unsupported-ease" : null;
        for (var i = start + 1; i < end; i++) {
            var m = easeMatrix(frames[i]);
            if (!m) return "classic";
            if (fallback) continue;
            var t = (i - start) / (end - start), p = t + ease / 100 * t * (1 - t);
            var dx = m.tx - (first.tx + p * (last.tx - first.tx));
            var dy = m.ty - (first.ty + p * (last.ty - first.ty));
            // Ticket tolerance: position 0.5 px, scale 1 %.
            if (Math.sqrt(dx * dx + dy * dy) > 0.5 ||
                Math.abs(m.a - (first.a + p * (last.a - first.a))) > 0.01 * m.a ||
                Math.abs(m.d - (first.d + p * (last.d - first.d))) > 0.01 * m.d) fallback = "ease-out-of-tolerance";
        }
        return fallback;
    }
    /**
     * Decomposes an orthogonal instance matrix for a group transform.
     * @param matrix Animate instance matrix.
     * @returns Transform components or null when the matrix is skewed or singular.
     */
    function groupTransform(matrix) {
        var sx = Math.sqrt(matrix.a * matrix.a + matrix.b * matrix.b);
        var sy = Math.sqrt(matrix.c * matrix.c + matrix.d * matrix.d);
        if (!sx || !sy || Math.abs(matrix.a * matrix.c + matrix.b * matrix.d) > 0.0001 * sx * sy) return null;
        return { tx: matrix.tx, ty: matrix.ty, rotation: Math.atan2(matrix.b, matrix.a) * 180 / Math.PI,
            sx: sx, sy: (matrix.a * matrix.d - matrix.b * matrix.c < 0 ? -sy : sy) };
    }
    /**
     * Reduces an angle delta into [0, 360).
     * @param value Degrees, possibly negative or beyond one turn.
     * @returns The equivalent non-negative angle below 360.
     */
    function positiveModulo(value) {
        return ((value % 360) + 360) % 360;
    }
    /**
     * Checks group interpolation against converted per-frame matrices.
     * @param frames Converted layer frames.
     * @param start First span frame.
     * @param end Terminal keyframe.
     * @param ease Numeric Classic ease.
     * @param customEase Whether the span uses unsupported ease settings.
     * @param total Unwrapped endpoint rotation delta from the span's rotate mode and turn count;
     *     the caller only passes it when its magnitude exceeds 0.001, so a non-rotating span
     *     never reaches this function (the old `classic` early return now lives in the caller).
     * @returns Fallback reason or the endpoint transforms.
     */
    function groupFallback(frames, start, end, ease, customEase, total) {
        if (customEase || !isFinite(ease) || Math.abs(ease) > 100) return "unsupported-ease";
        var endpoints = [];
        for (var endpointFrame = start; endpointFrame <= end; endpointFrame += end - start) {
            var endpoint = frames[endpointFrame], el = endpoint && endpoint.elements.length === 1 && endpoint.elements[0];
            if (!el || !el.libraryItem || !el.libraryItem.timeline || el.libraryItem.timeline.frameCount !== 1) return "classic";
            endpoints.push(groupTransform(el.matrix));
        }
        if (!endpoints[0] || !endpoints[1]) return "skew";
        endpoints[1].rotation = endpoints[0].rotation + total;
        var fallback = null;
        var maxima = { position: { error: 0 }, scale: { error: 0 }, rotation: { error: 0 } };
        var matrices = [];
        var xx = 0, xy = 0, yy = 0, xv = 0, yv = 0;
        for (var fitFrame = start + 1; fitFrame < end; fitFrame++) {
            var fitElement = frames[fitFrame] && frames[fitFrame].elements.length === 1 && frames[fitFrame].elements[0];
            var fit = fitElement && groupTransform(fitElement.matrix);
            if (!fit) return "skew";
            var fitT = (fitFrame - start) / (end - start), fitEased = fitT + ease / 100 * fitT * (1 - fitT);
            var fitFirst = endpoints[0], fitLast = endpoints[1];
            var ax = fitElement.matrix.a - (1 - fitEased) * frames[start].elements[0].matrix.a -
                fitEased * frames[end].elements[0].matrix.a;
            var ac = fitElement.matrix.c - (1 - fitEased) * frames[start].elements[0].matrix.c -
                fitEased * frames[end].elements[0].matrix.c;
            var ab = fitElement.matrix.b - (1 - fitEased) * frames[start].elements[0].matrix.b -
                fitEased * frames[end].elements[0].matrix.b;
            var ad = fitElement.matrix.d - (1 - fitEased) * frames[start].elements[0].matrix.d -
                fitEased * frames[end].elements[0].matrix.d;
            var bx = (1 - fitEased) * fitFirst.tx + fitEased * fitLast.tx - fit.tx;
            var by = (1 - fitEased) * fitFirst.ty + fitEased * fitLast.ty - fit.ty;
            xx += ax * ax + ab * ab;
            xy += ax * ac + ab * ad;
            yy += ac * ac + ad * ad;
            xv += ax * bx + ab * by;
            yv += ac * bx + ad * by;
        }
        var determinant = xx * yy - xy * xy;
        if (!isFinite(determinant) || Math.abs(determinant) < 0.000000000001 * Math.max(1, xx * yy)) {
            return { reason: "group-out-of-tolerance", detail: "channels=position:degenerate-pivot" };
        }
        var anchorX = (xv * yy - yv * xy) / determinant;
        var anchorY = (yv * xx - xv * xy) / determinant;
        if (!isFinite(anchorX) || !isFinite(anchorY)) {
            return { reason: "group-out-of-tolerance", detail: "channels=position:degenerate-pivot" };
        }
        var firstMatrix = frames[start].elements[0].matrix, lastMatrix = frames[end].elements[0].matrix;
        var firstWorld = { x: firstMatrix.tx + firstMatrix.a * anchorX + firstMatrix.c * anchorY,
            y: firstMatrix.ty + firstMatrix.b * anchorX + firstMatrix.d * anchorY };
        var lastWorld = { x: lastMatrix.tx + lastMatrix.a * anchorX + lastMatrix.c * anchorY,
            y: lastMatrix.ty + lastMatrix.b * anchorX + lastMatrix.d * anchorY };
        for (var sample = start; sample <= end; sample++) {
            var frame = frames[sample], element = frame && frame.elements.length === 1 && frame.elements[0];
            var actual = element && groupTransform(element.matrix);
            if (!actual) return "skew";
            matrices.push({ frame: sample, value: sample + ":" + actual.tx + "," + actual.ty + "," + actual.rotation + "," + actual.sx + "," + actual.sy });
            if (sample === start || sample === end) continue;
            var t = (sample - start) / (end - start), eased = t + ease / 100 * t * (1 - t);
            var tx = firstWorld.x + eased * (lastWorld.x - firstWorld.x);
            var ty = firstWorld.y + eased * (lastWorld.y - firstWorld.y);
            var rotation = endpoints[0].rotation + eased * total;
            var sx = endpoints[0].sx + eased * (endpoints[1].sx - endpoints[0].sx);
            var sy = endpoints[0].sy + eased * (endpoints[1].sy - endpoints[0].sy);
            var positionActual = { tx: element.matrix.tx + element.matrix.a * anchorX + element.matrix.c * anchorY,
                ty: element.matrix.ty + element.matrix.b * anchorX + element.matrix.d * anchorY };
            var errors = {
                position: Math.sqrt(Math.pow(tx - positionActual.tx, 2) + Math.pow(ty - positionActual.ty, 2)),
                scale: Math.max(Math.abs(actual.sx - sx) / Math.abs(actual.sx) * 100,
                    Math.abs(actual.sy - sy) / Math.abs(actual.sy) * 100),
                // Compared mod 360, so a >180-degree change between frames, or a span with no mid
                // frames, cannot confirm direction or turn count; those rest on the probed formulas
                // in docs/animate-quirks.md.
                rotation: Math.abs(positiveModulo(actual.rotation - rotation + 180) - 180)
            };
            var candidates = { tx: tx, ty: ty, rotation: rotation, sx: sx, sy: sy };
            var channels = [
                ["position", GROUP_POSITION_TOLERANCE],
                ["scale", GROUP_SCALE_TOLERANCE * 100],
                ["rotation", GROUP_ROTATION_TOLERANCE]
            ];
            for (var channelIndex = 0; channelIndex < channels.length; channelIndex++) {
                var channel = channels[channelIndex][0], tolerance = channels[channelIndex][1];
                if (errors[channel] > maxima[channel].error) {
                    maxima[channel] = { error: errors[channel], frame: sample, candidate: candidates,
                        actual: channel === "position" ? positionActual : actual };
                }
                if (errors[channel] > tolerance) fallback = "group-out-of-tolerance";
            }
        }
        if (fallback === "group-out-of-tolerance") {
            var detail = "channels=";
            var details = [];
            var detailFrames = {};
            for (var name in maxima) {
                var tolerance;
                for (var channelIndex = 0; channelIndex < channels.length; channelIndex++) {
                    if (channels[channelIndex][0] === name) tolerance = channels[channelIndex][1];
                }
                if (maxima[name].error > tolerance) {
                    var peak = maxima[name];
                    for (var nearby = Math.max(start, peak.frame - 2); nearby <= Math.min(end, peak.frame + 2); nearby++) {
                        detailFrames[nearby] = true;
                    }
                    detailFrames[peak.frame] = true;
                    details.push(name + ":" + peak.error + ">" + tolerance +
                        "@frame" + peak.frame + ":candidate=" + peak.candidate.tx + "," + peak.candidate.ty + "," +
                        peak.candidate.rotation + "," + peak.candidate.sx + "," + peak.candidate.sy +
                        ":actual=" + peak.actual.tx + "," + peak.actual.ty + "," + peak.actual.rotation + "," +
                        peak.actual.sx + "," + peak.actual.sy);
                }
            }
            detail += details.join(";");
            var frameDetails = [];
            for (var matrixIndex = 0; matrixIndex < matrices.length; matrixIndex++) {
                if (detailFrames[matrices[matrixIndex].frame]) frameDetails.push(matrices[matrixIndex].value);
            }
            return { reason: "group-out-of-tolerance", detail: detail + ";ease=" + ease +
                ";start=" + endpoints[0].tx + "," + endpoints[0].ty + "," + endpoints[0].rotation + "," +
                endpoints[0].sx + "," + endpoints[0].sy + ";end=" + endpoints[1].tx + "," +
                endpoints[1].ty + "," + endpoints[1].rotation + "," + endpoints[1].sx + "," +
                endpoints[1].sy + ";frames=" + frameDetails.join(";") };
        }
        endpoints[0].anchorX = anchorX;
        endpoints[0].anchorY = anchorY;
        endpoints[0].worldX = firstWorld.x;
        endpoints[0].worldY = firstWorld.y;
        endpoints[1].worldX = lastWorld.x;
        endpoints[1].worldY = lastWorld.y;
        return endpoints;
    }
    /**
     * Builds the lookup key for one baked frame.
     * @param scope Library item name, or an empty string for the main timeline.
     * @param layerIndex Zero-based layer index.
     * @param frameIndex Zero-based frame index.
     * @returns Key for the baked-frame map.
     */
    function bakeKey(scope, layerIndex, frameIndex) {
        return "$" + scope + "|" + layerIndex + "|" + frameIndex;
    }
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
        var first = symbolType === "graphic" ? Number(instance.firstFrame) : 0;
        var loop = symbolType === "graphic" ? String(instance.loop || "loop") : "loop";
        var length = symbolTimeline.frameCount || 1;
        if (!isFinite(first) || first < 0 ||
            (loop !== "loop" && loop !== "play once" && loop !== "single frame")) return null;
        var frame = loop === "loop"
            ? (first + elapsedFrame) % length
            : loop === "play once"
                ? Math.min(first + elapsedFrame, length - 1)
                : Math.min(first, length - 1);
        if (symbolType === "movie clip") {
            var playback = movieScriptFrame(symbolTimeline, elapsedFrame, "$" + item.name, scriptPlans);
            if (playback.kind) return { frame: frame, kind: playback.kind };
            frame = playback.frame;
        }
        return { frame: frame, kind: null };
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
        if ((symbolType !== "graphic" && symbolType !== "movie clip") || !item.timeline ||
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
    var hasTween = hasTweenInRange(timeline, firstFrame, lastFrame);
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
        for (var spanLayer = 0; spanLayer < spanTimeline.layers.length; spanLayer++) {
            var spanLayerInfo = spanTimeline.layers[spanLayer];
            if (spanLayerInfo.layerType === "mask" || spanLayerInfo.layerType === "masked") continue;
            var spanIndex = 0;
            while (spanIndex < spanLayerInfo.frames.length) {
                var spanFrame = spanLayerInfo.frames[spanIndex];
                var readLength = Number(spanFrame && spanFrame.duration);
                var validLength = isFinite(readLength) && readLength > 0 && Math.floor(readLength) === readLength;
                var spanLength = validLength ? readLength : 1;
                var spanStart = spanIndex;
                spanIndex += spanLength;
                var type = spanFrame && spanFrame.tweenType;
                var kind = type === "motion" ? "classic" : type === "shape" ? "shape" : null;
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
                if (result === "classic" && !scope && (customEase || typeof ease === "number") &&
                    spanStart >= from && spanIndex <= to && spanIndex - spanStart > 1) {
                    var startEl = spanLayerInfo.frames[spanStart].elements.length === 1 && spanLayerInfo.frames[spanStart].elements[0];
                    var endEl = spanLayerInfo.frames[spanIndex].elements.length === 1 && spanLayerInfo.frames[spanIndex].elements[0];
                    var endpoints = startEl && endEl;
                    var startAngle = endpoints && Math.atan2(startEl.matrix.b, startEl.matrix.a) * 180 / Math.PI;
                    var endAngle = endpoints && Math.atan2(endEl.matrix.b, endEl.matrix.a) * 180 / Math.PI;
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
                    if (eligible && endpoints) {
                        total = rotateMode === "auto" ? positiveModulo(rawDelta + 180) - 180
                            : rotateMode === "clockwise" ? positiveModulo(rawDelta) + 360 * turns
                                : -positiveModulo(-rawDelta) - 360 * turns;
                    }
                    // Metadata this exporter cannot honour only costs a span the compact E row when its
                    // endpoints actually rotate; a translate/scale-only span keeps it.
                    if (endpoints && !eligible && Math.abs(rawDelta) > 0.001) result = "rotation-mode";
                    else if (total !== null && Math.abs(total) > 0.001) {
                        var groupResult = groupFallback(spanLayerInfo.frames, spanStart, spanIndex, ease, customEase, total);
                        if (groupResult instanceof Array) {
                            result = "group";
                            groupSpans.push({ layer: spanLayer, start: spanStart, end: spanIndex,
                                ease: ease, first: groupResult[0], last: groupResult[1],
                                anchorX: groupResult[0].anchorX, anchorY: groupResult[0].anchorY });
                            groupStarts[bakeKey("", spanLayer, spanStart)] = true;
                            for (var suppressFrame = spanStart; suppressFrame <= spanIndex; suppressFrame++) {
                                groupSuppress[bakeKey("", spanLayer, suppressFrame)] = true;
                            }
                        } else result = groupResult;
                    } else {
                        var fallback = easeFallback(spanLayerInfo.frames, spanStart, spanIndex, ease, customEase);
                        if (fallback) result = fallback;
                        else easeSpans.push({ layer: spanLayer, start: spanStart, end: spanIndex, ease: ease });
                    }
                }
                for (var bakedFrame = spanStart; bakedFrame < spanIndex; bakedFrame++) {
                    bakeResults[bakeKey(scope, spanLayer, bakedFrame)] = result;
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
    /**
     * Records one diagnostic row.
     * @param frameIndex Zero-based timeline frame.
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
            diag(frameIndex, layerName, "tween-baked", result.reason + ";" + result.detail);
            return false;
        }
        if (result === "group") return false;
        if (result === "classic" || result === "shape" || result === "unsupported-ease" ||
            result === "ease-out-of-tolerance" || result === "rotation-mode" ||
            result === "skew" || result === "group-out-of-tolerance") {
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
     * Extracts supported rectangles from one symbol instance.
     * @param instance Animate symbol instance.
     * @param parentFrame Parent timeline frame.
     * @param elapsedFrame Frames elapsed since this layer exposure began.
     * @param layerName Parent layer name.
     * @param parentMatrix Composed ancestor transform, or null on the stage.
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
        if ((symbolType !== "graphic" && symbolType !== "movie clip") || !item.timeline) {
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
            var itemKey = "$" + item.name;
            if (!skipCopyForSourceLinks && !enteredSymbolItems[itemKey]) {
                doc.library.editItem(item.name);
                doc.exitEditMode();
                enteredSymbolItems[itemKey] = true;
            }
            symbolTimeline = item.timeline;
            if (symbolType === "movie clip") {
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
                for (var symbolElement = elements.length - 1; symbolElement >= 0; symbolElement--) {
                    var child = elements[symbolElement];
                    if (isMask) {
                        diag(parentFrame, layerName, "mask");
                    } else if (child.elementType === "instance" && child.instanceType === "symbol") {
                        var childElapsed = innerFrame - Number(frame.startFrame || 0);
                        var descendants = readSymbol(child, parentFrame, childElapsed, layerName, matrix);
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
    try {
        for (var frameIndex = firstFrame; frameIndex <= lastFrame; frameIndex++) {
            if (!fl.getDocumentDOM() || fl.getDocumentDOM().pathURI !== targetPathURI) {
                throw new Error("The active document changed during Lottie export.");
            }
            timeline.currentFrame = frameIndex;
            var shapes = [];
            for (layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
                var layer = timeline.layers[layerIndex];
                var layerName = String(layer.name || "Layer " + layerIndex);
                var layerFrame = layer.frames[frameIndex];
                var elements = layerFrame ? layerFrame.elements : null;
                if (layerFrame && layerFrame.startFrame === frameIndex && /\S/.test(String(layerFrame.actionScript || ""))) {
                    diag(frameIndex, layerName, "frame-script");
                }
                if (!elements) {
                    continue;
                }
                var isMask = layer.layerType === "mask" || layer.layerType === "masked";
                var bakeResult = bakeResults[bakeKey("", layerIndex, frameIndex)];
                if (groupSuppress[bakeKey("", layerIndex, frameIndex)] &&
                    !groupStarts[bakeKey("", layerIndex, frameIndex)]) {
                    // Keep later layers' shape slots stable: placeholders replace the span's start-frame shapes.
                    // Relies on ascending frameIndex so the span's start frame already recorded groupSlotCounts.
                    // bakeSpans only groups stage spans (!scope) lying wholly inside the export range, so the
                    // start frame is always visited first and the per-stage-layer count always exists.
                    if (groupSlotCounts[layerIndex] === undefined) {
                        throw new Error("A grouped span's start frame was not read before its later frames.");
                    }
                    for (var holdIndex = 0; holdIndex < groupSlotCounts[layerIndex]; holdIndex++) {
                        shapes.push({ shape: null, layerName: layerName, rectangle: { skip: true } });
                    }
                    continue;
                }
                var shapesBefore = shapes.length;
                if (!isMask && skipTweenFrame(layerFrame, bakeKey("", layerIndex, frameIndex), frameIndex, layerName)) continue;
                for (var elementIndex = elements.length - 1; elementIndex >= 0; elementIndex--) {
                    var element = elements[elementIndex];
                    if (isMask) {
                        diag(frameIndex, layerName, "mask");
                    } else if (element.elementType === "instance" && element.instanceType === "symbol") {
                        var elapsedFrame = frameIndex - Number(layerFrame.startFrame || 0);
                        var expanded = readSymbol(element, frameIndex, elapsedFrame, layerName, null,
                            !!groupStarts[bakeKey("", layerIndex, frameIndex)]);
                        if (elements.length === 1 && expanded.length === 1 && !expanded[0].rectangle.paths &&
                            !expanded[0].rectangle.stroke) {
                            stageSlots[bakeKey("", layerIndex, frameIndex)] = shapes.length;
                        }
                        for (var expandedIndex = 0; expandedIndex < expanded.length; expandedIndex++) {
                            shapes.push({ shape: null, layerName: expanded[expandedIndex].layerName,
                                rectangle: expanded[expandedIndex].rectangle });
                        }
                    } else if (isRawShape(element)) {
                        shapes.push({
                            shape: element.contours ? element : element.shape,
                            layerName: layerName
                        });
                    } else {
                        diag(frameIndex, layerName, elementKind(element));
                    }
                }
                if (groupStarts[bakeKey("", layerIndex, frameIndex)]) groupSlotCounts[layerIndex] = shapes.length - shapesBefore;
            }
            for (var shapeIndex = 0; shapeIndex < shapes.length; shapeIndex++) {
                var rectangle = shapes[shapeIndex].rectangle || readRectangle(shapes[shapeIndex].shape);
                if (rectangle.kind) {
                    diag(frameIndex, shapes[shapeIndex].layerName, rectangle.kind);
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
                                encodeURIComponent(shapes[shapeIndex].layerName) +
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
        for (var easeIndex = 0; easeIndex < easeSpans.length; easeIndex++) {
            var span = easeSpans[easeIndex], slot = stageSlots[bakeKey("", span.layer, span.start)];
            if (slot === undefined) continue;
            var stable = true;
            for (var sample = span.start + 1; sample <= span.end; sample++) {
                if (stageSlots[bakeKey("", span.layer, sample)] !== slot) stable = false;
            }
            if (stable) output.push("E|" + span.start + "|" + span.end + "|" + slot + "|" + span.ease);
        }
        for (var groupIndex = 0; groupIndex < groupSpans.length; groupIndex++) {
            var group = groupSpans[groupIndex], groupSlot = stageSlots[bakeKey("", group.layer, group.start)];
            if (groupSlot === undefined) continue;
            var a = group.first, b = group.last;
            output.push("G|" + group.start + "|" + group.end + "|" + groupSlot + "|" + group.ease + "|" +
                [group.anchorX, group.anchorY, a.worldX, a.worldY, a.rotation, a.sx, a.sy,
                    b.worldX, b.worldY, b.rotation, b.sx, b.sy].join("|"));
        }
        // The JSFL runner JSON-parses every result, so the line protocol travels as one JSON string.
        return serialize(output.join("\n"));
    } finally {
        timeline.currentFrame = oldFrame;
        cleanupCopy();
    }
})()
