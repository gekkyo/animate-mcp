// @requires lottie/tween-group, lottie/extraction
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
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param spanTimeline Timeline of the disposable copy (main timeline or a Library item timeline).
 * @param scope Library item name, or an empty string for the main timeline.
 * @param from First zero-based frame that must be baked.
 * @param to Last zero-based frame that must be baked.
 */
function bakeSpans(state, spanTimeline, scope, from, to) {
    var bakeResults = state.bakeResults, groupSlots = state.groupSlots, groupState = state.groupState,
        scopeEase = state.scopeEase, scopeGroups = state.scopeGroups, scopeKeyframes = state.scopeKeyframes;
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
                    var rotateTarget = instanceSpanTarget(state, spanLayerInfo.frames, spanIndex, startEl, stageScope,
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
                } else if (instanceSpanTarget(state, spanLayerInfo.frames, spanIndex, startEl, stageScope, beforeRange)) {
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
