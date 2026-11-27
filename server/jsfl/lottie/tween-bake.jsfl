// @requires lottie/tween-group, lottie/extraction
/**
 * Reads the color effect a keyframe's element uses.
 * @param keyFrame Animate frame object at a span's start or end keyframe, or undefined.
 * @returns `{ kind, alpha, readable }`: kind is `none`, `alpha` or `other`; alpha is the effect's
 *     percent (100 for none); readable is false when an alpha percent is not a finite number.
 */
function keyColorInfo(keyFrame) {
    var keyElements = keyFrame && keyFrame.elements ? keyFrame.elements : [];
    var kind = "none", alpha = 100, readable = true;
    for (var keyIndex = 0; keyIndex < keyElements.length; keyIndex++) {
        var colorMode = keyElements[keyIndex].colorMode;
        if (!colorMode || colorMode === "none") continue;
        if (colorMode !== "alpha") return { kind: "other", alpha: 100, readable: true };
        kind = "alpha";
        var percent = Number(keyElements[keyIndex].colorAlphaPercent);
        if (!isFinite(percent)) readable = false;
        else alpha = Math.max(0, Math.min(100, percent));
    }
    return { kind: kind, alpha: alpha, readable: readable };
}

/**
 * Reads one converted frame's alpha. Animate writes the interpolated Classic alpha as
 * `colorMode="advanced"` with `colorAlphaPercent` on intermediate keys, while the unaffected
 * start frame may read `none` (100).
 * @param keyFrame Converted Animate frame object.
 * @returns Alpha percent, or null when the frame has no readable alpha value.
 */
function convertedAlphaValue(keyFrame) {
    var keyElements = keyFrame && keyFrame.elements ? keyFrame.elements : [];
    for (var keyIndex = 0; keyIndex < keyElements.length; keyIndex++) {
        var colorMode = keyElements[keyIndex].colorMode;
        if (!colorMode || colorMode === "none") continue;
        if (colorMode !== "alpha" && colorMode !== "advanced") return null;
        var percent = Number(keyElements[keyIndex].colorAlphaPercent);
        return isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null;
    }
    return 100;
}

/**
 * Reads the alpha of every frame a Classic alpha span's conversion produced.
 * @param frames Span layer's frame list after `convertToKeyframes`.
 * @param start First converted frame.
 * @param end Terminal keyframe (not part of the conversion).
 * @returns Per-frame alpha, or null when a frame has no readable alpha effect.
 */
function convertedAlphaValues(frames, start, end) {
    var values = [];
    for (var frameIndex = start; frameIndex < end; frameIndex++) {
        var alpha = convertedAlphaValue(frames[frameIndex]);
        if (alpha === null) return null;
        values.push(alpha);
    }
    return values;
}

/**
 * Classifies a span's target when it is a MovieClip whose playback would freeze on the flattened
 * per-frame path (each converted keyframe reads inner frame 0).
 * @param keyFrame Span start keyframe, or undefined.
 * @returns "multi" for a readable multi-frame clip, "unreadable" when Animate returned no usable
 *     frame count, else null.
 */
function movieClipAlphaKind(keyFrame) {
    var keyElements = keyFrame && keyFrame.elements ? keyFrame.elements : [];
    if (keyElements.length !== 1 || !symbolElement(keyElements[0])) return null;
    var element = keyElements[0];
    if (instanceBehavior(element) !== SYMBOL_MOVIE_CLIP) return null;
    var item = element.libraryItem;
    var frameCount = item && item.timeline ? Number(item.timeline.frameCount) : NaN;
    if (!isFinite(frameCount) || Math.floor(frameCount) !== frameCount) return "unreadable";
    return frameCount > 1 ? "multi" : null;
}

/**
 * Converts tween spans of one timeline to keyframes and records the conversion outcomes.
 * Spans stay unconverted when they change a brightness, tint or advanced color effect and report
 * `color-effect`, when Animate refuses the conversion, or when readback shows frames that are still
 * not keyframes. An alpha-only span converts and bakes per frame; when its converted alpha readback
 * is missing or stale, it is omitted with `alpha-readback`. An alpha span targeting a multi-frame
 * (or unreadable-frame-count) MovieClip keeps the tween omission instead of freezing the clip.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param spanTimeline Timeline of the disposable copy (main timeline or a Library item timeline).
 * @param scope Library item name, or an empty string for the main timeline.
 * @param from First zero-based frame that must be baked.
 * @param to Last zero-based frame that must be baked.
 */
function bakeSpans(state, spanTimeline, scope, from, to) {
    var bakeResults = state.bakeResults, classicAlphas = state.classicAlphas, groupSlots = state.groupSlots,
        groupState = state.groupState, scopeEase = state.scopeEase, scopeGroups = state.scopeGroups,
        scopeKeyframes = state.scopeKeyframes;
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
                !spanLayerInfo.frames[spanIndex]) continue;
            var startColor = keyColorInfo(spanFrame);
            var endColor = keyColorInfo(spanLayerInfo.frames[spanIndex]);
            var alphaSpan = startColor.kind === "alpha" || endColor.kind === "alpha";
            var otherColor = startColor.kind === "other" || endColor.kind === "other";
            // Any brightness, tint or advanced endpoint reports the static color-effect kind for the
            // span's frames; its terminal keyframe follows the static color-effect rule too.
            if (otherColor) {
                for (var colorFrame = spanStart; colorFrame < spanIndex; colorFrame++) {
                    bakeResults[bakeKey(scope, spanLayer, colorFrame)] = "color-effect";
                }
                continue;
            }
            // Only a stage MovieClip with a readable multi-frame timeline keeps the row path; an
            // unreadable frame count or a nested clip keeps the conservative omission.
            var alphaClipKind = alphaSpan ? movieClipAlphaKind(spanFrame) : null;
            if (alphaClipKind === "unreadable" || (alphaClipKind === "multi" && !stageScope)) continue;
            var alphaMovieClip = alphaClipKind === "multi";
            // Ticket 01 probe: the end keyframe belongs to the item it holds there, so an item swap
            // at N leaves the old item's row ending at N-1 and starts the new item's row at N.
            var alphaEndSwap = false;
            if (alphaMovieClip) {
                var swapEndEl = spanLayerInfo.frames[spanIndex].elements.length === 1 &&
                    spanLayerInfo.frames[spanIndex].elements[0];
                var swapStartEl = spanFrame.elements && spanFrame.elements.length === 1 && spanFrame.elements[0];
                alphaEndSwap = !!(swapEndEl && swapStartEl && swapEndEl.libraryItem && swapStartEl.libraryItem &&
                    swapEndEl.libraryItem.name !== swapStartEl.libraryItem.name);
            }
            // The row path reads the span's own last frame; frame N belongs to the new item.
            var spanEnd = alphaEndSwap ? spanIndex - 1 : spanIndex;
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
            // Live probe: converted Classic alpha keys read colorMode "advanced" with the
            // interpolated colorAlphaPercent (verification-runs/lottie-render-2026-11-24T04-00-03-574Z-75751/tween/alpha/convert-readback.tsv).
            if (alphaSpan && result === kind) {
                var spanAlphas = convertedAlphaValues(spanLayerInfo.frames, spanStart, spanIndex);
                var alphaStale = !spanAlphas;
                // A stale readback keeps every converted frame at the start value while the
                // authoring endpoints differ; a constant span has nothing to distrust, and one
                // converted frame can only hold the start value.
                if (!alphaStale && spanAlphas.length > 1 &&
                    Math.abs(startColor.alpha - endColor.alpha) > 0.001) {
                    alphaStale = true;
                    for (var alphaIndex = 1; alphaIndex < spanAlphas.length; alphaIndex++) {
                        if (Math.abs(spanAlphas[alphaIndex] - spanAlphas[0]) > 0.001) {
                            alphaStale = false;
                            break;
                        }
                    }
                }
                if (alphaStale) result = "alpha-readback";
                else {
                    // Extraction reads these converted values instead of the advanced color mode.
                    for (var alphaValueIndex = 0; alphaValueIndex < spanAlphas.length; alphaValueIndex++) {
                        classicAlphas[bakeKey(scope, spanLayer, spanStart + alphaValueIndex)] =
                            spanAlphas[alphaValueIndex];
                    }
                }
            }
            // A span that starts before the exported range keeps the group/rotation decisions: its
            // converted copy carries the full-span endpoints/ease, and the converter's G keys keep
            // the full span so every exported frame shows the full-export pose. The compact E path
            // still needs both endpoints inside the range below. An alpha span flattens instead, so
            // its per-frame opacity keys and transform ride the same baked layer.
            // A span whose own frames are one or none (an end swap leaves spanEnd at N-1) cannot form
            // a G span, and its terminal must sit past the range start to be read at all.
            if ((!alphaSpan || alphaMovieClip) && result === "classic" && (customEase || typeof ease === "number") &&
                spanEnd - spanStart > 1 && spanEnd > from) {
                var beforeRange = spanStart < from;
                var startEl = spanLayerInfo.frames[spanStart].elements.length === 1 && spanLayerInfo.frames[spanStart].elements[0];
                var endEl = spanLayerInfo.frames[spanEnd].elements.length === 1 && spanLayerInfo.frames[spanEnd].elements[0];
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
                    var rotateTarget = instanceSpanTarget(state, spanLayerInfo.frames, spanEnd, startEl, stageScope,
                        beforeRange);
                    // Recorded slice: a multi-frame target admits only an auto/zero-turn span (the
                    // live-probed rotation; docs/adr/0008). Auto with a nonzero turn count or another
                    // mode keeps the rotation-mode bake, and the record keeps instanceTarget false so
                    // the layer still fits its rotation pivot instead of assuming the origin.
                    if (rotateTarget && !groupTargetFits(startEl.libraryItem, false) &&
                        (rotateMode !== "auto" || turns !== 0)) {
                        result = "rotation-mode";
                    } else {
                        result = addGroupSpan(layerGroups, spanLayerInfo.frames, spanLayer, spanStart, spanEnd,
                            ease, customEase, total, rotateTarget ? "rotation" : "shape", startEl);
                    }
                } else if (instanceSpanTarget(state, spanLayerInfo.frames, spanEnd, startEl, stageScope, beforeRange)) {
                    // A non-rotating span on a nested Graphic or a stage MovieClip keeps one shared
                    // precomp instead of flattening the target per frame; the compact E path stays
                    // only for the single E-compactable placement (see keepsCompactPath).
                    result = addGroupSpan(layerGroups, spanLayerInfo.frames, spanLayer, spanStart, spanEnd,
                        ease, customEase, 0, "instance", startEl);
                } else if (spanStart >= from && spanIndex <= to) {
                    var fallback = easeFallback(spanLayerInfo.frames, spanStart, spanIndex, ease, customEase);
                    if (fallback) result = fallback;
                    else easeSpans.push({ layer: spanLayer, start: spanStart, end: spanIndex, ease: ease });
                }
            }
            if (alphaMovieClip && result === "group") {
                var groupCandidate = layerGroups[layerGroups.length - 1];
                groupCandidate.alphaMovieClip = true;
                // Marks the last frame that belongs to the old item: frame N starts the new item's row.
                groupCandidate.endSwap = alphaEndSwap;
            }
            // A MovieClip whose alpha span cannot take the row/G path is omitted rather than
            // flattened with a frozen playhead; a specific conversion failure keeps its reason.
            if (alphaMovieClip && result !== "group" && result !== "alpha-readback" &&
                result !== "convert-failed" && result !== "not-keyframed") result = "movieclip-alpha";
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
                    if (groupSpan.alphaMovieClip) {
                        groupReason = "movieclip-alpha";
                    } else if (groupSpan.instanceTarget && groupSpan.end <= to) {
                        groupReason = easeFallback(spanLayerInfo.frames, groupSpan.start, groupSpan.end,
                            groupSpan.ease, groupSpan.customEase);
                        if (!groupReason) {
                            easeSpans.push({ layer: groupSpan.layer, start: groupSpan.start,
                                end: groupSpan.end, ease: groupSpan.ease });
                            groupReason = "classic";
                        }
                    }
                    // An end swap's frame N-1 is inside the old span but outside [start, end);
                    // include it so no old frame keeps the committed "group" result.
                    var groupLimit = groupSpan.end + (groupSpan.endSwap ? 1 : 0);
                    for (var groupFrame = groupSpan.start; groupFrame < groupLimit; groupFrame++) {
                        bakeResults[bakeKey(scope, spanLayer, groupFrame)] = groupReason;
                    }
                }
            }
        }
    }
}
