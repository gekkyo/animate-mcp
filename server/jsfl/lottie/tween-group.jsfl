/**
 * Reads the behavior the published movie plays for one symbol instance.
 * Animate publishes the instance's symbolType, including a written or swap-stale value (probe,
 * docs/animate-quirks.md), so it wins; the library item type is the fallback when it is unreadable.
 * @param instance Animate symbol instance.
 * @returns Playback behavior token ("graphic", "movie clip", ...).
 */
function instanceBehavior(instance) {
    var item = instance && instance.libraryItem;
    return String((instance && instance.symbolType) || (item && item.itemType));
}
var GROUP_POSITION_TOLERANCE = 0.5, GROUP_SCALE_TOLERANCE = 0.01, GROUP_ROTATION_TOLERANCE = 1;
// Group channels with their documented tolerances: position px, scale percent, rotation degrees.
var GROUP_CHANNELS = [
    ["position", GROUP_POSITION_TOLERANCE],
    ["scale", GROUP_SCALE_TOLERANCE * 100],
    ["rotation", GROUP_ROTATION_TOLERANCE]
];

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
 * Measures a transform against an expected transform on the group channels.
 * @param actual Decomposed frame transform.
 * @param expected Decomposed expected transform; its `tx`/`ty` are ignored.
 * @param positionError Position error in pixels (matrix translation or pivot world position).
 * @returns Position error, scale error in percent, and rotation error in degrees.
 */
function groupChannelErrors(actual, expected, positionError) {
    return {
        position: positionError,
        scale: Math.max(Math.abs(actual.sx - expected.sx) / Math.abs(actual.sx) * 100,
            Math.abs(actual.sy - expected.sy) / Math.abs(actual.sy) * 100),
        rotation: Math.abs(positiveModulo(actual.rotation - expected.rotation + 180) - 180)
    };
}
/**
 * Tells whether a span target keeps the group path's one-frame assumption.
 * A multi-frame item fits only for an admitted instance target, whose rows carry its playback `tm`
 * (one per tween keyframe for a Graphic, one for a MovieClip's continuous appearance; see
 * `instanceSpanTarget` in lottie/extraction.jsfl).
 * @param item Animate Library item, possibly missing.
 * @param multiFrame Whether an admitted multi-frame instance target is allowed.
 * @returns True for a one-frame item, or an admitted multi-frame item.
 */
function groupTargetFits(item, multiFrame) {
    return !!item && !!item.timeline && (multiFrame === true || item.timeline.frameCount === 1);
}
/**
 * Reads a rotating span's endpoint transforms and unwrapped rotation.
 * @param frames Converted layer frames.
 * @param start First span frame.
 * @param end Terminal keyframe.
 * @param ease Numeric Classic ease.
 * @param customEase Whether the span uses unsupported ease settings.
 * @param total Unwrapped endpoint rotation delta from the span's rotate mode and turn count;
 *     the caller only passes it when its magnitude exceeds 0.001, so a non-rotating span
 *     never reaches this function with a turn total, and an instance span passes 0.
 * @param multiFrame Whether an instance target may hold a multi-frame Graphic or MovieClip (its rows carry `tm`).
 * @returns Fallback reason or the start and end transforms.
 */
function groupSpanEndpoints(frames, start, end, ease, customEase, total, multiFrame) {
    if (customEase || !isFinite(ease) || Math.abs(ease) > 100) return "unsupported-ease";
    var endpoints = [], endpointItem = null;
    for (var endpointFrame = start; endpointFrame <= end; endpointFrame += end - start) {
        var endpoint = frames[endpointFrame], el = endpoint && endpoint.elements.length === 1 && endpoint.elements[0];
        if (!el || !groupTargetFits(el.libraryItem, multiFrame)) return "classic";
        // A span that swaps its item before its last frame cannot share one static symbol; the end
        // keyframe itself is excluded for an end swap (tween-bake passes the old item's last frame).
        if (endpointItem === null) endpointItem = el.libraryItem.name;
        else if (el.libraryItem.name !== endpointItem) return "classic;group=item";
        endpoints.push(groupTransform(el.matrix));
    }
    if (!endpoints[0] || !endpoints[1]) return "skew";
    endpoints[1].rotation = endpoints[0].rotation + total;
    return endpoints;
}
/**
 * Reads one span's endpoint transforms and adds it as a candidate group transform.
 * @param groups Candidate list of the current scope layer.
 * @param frames Converted layer frames.
 * @param layer Zero-based scope layer index.
 * @param start First span frame.
 * @param end Terminal keyframe.
 * @param ease Numeric Classic ease.
 * @param customEase Whether the span uses unsupported ease settings.
 * @param total Unwrapped endpoint rotation delta; a non-rotating instance span passes 0.
 * @param mode Instance-row admission: `shape` for a flattened group, `instance` for a non-rotating
 *     instance span, `rotation` for a rotating instance span, which still fits its rotation pivot.
 * @param startEl Span start element.
 * @returns `group` when the candidate was added, else the bake reason.
 */
function addGroupSpan(groups, frames, layer, start, end, ease, customEase, total, mode, startEl) {
    var item = startEl.libraryItem;
    var instanceTarget = mode === "instance";
    // A rotating instance span (mode "rotation") admits a multi-frame target too, while staying out
    // of `instanceTarget` so the layer still fits its pivot rather than assuming the origin.
    var multiFrame = (mode === "instance" || mode === "rotation") && !groupTargetFits(item, false);
    var endpoints = groupSpanEndpoints(frames, start, end, ease, customEase, total, multiFrame);
    if (!(endpoints instanceof Array)) return endpoints;
    // groupSpanEndpoints proved both endpoints' items exist, so the name read below is safe.
    groups.push({ layer: layer, start: start, end: end, ease: ease, customEase: customEase,
        first: endpoints[0], last: endpoints[1], item: item.name,
        // lottie/extraction.jsfl picks per-keyframe runs or one appearance run from this token.
        symbolType: instanceBehavior(startEl),
        instanceTarget: instanceTarget, multiFrame: multiFrame });
    return "group";
}
/**
 * Solves the pivot shared by every group candidate of one stage layer.
 * Each span fitted alone absorbs its own residuals into a different pivot (2026-11-20 run:
 * two halves of one rotation differed by 0.86 px), so one layer-wide fit is required.
 * @param frames Converted layer frames.
 * @param candidates Group spans with validated endpoints.
 * @returns Shared anchor, or a fallback with detail.
 */
function groupJointAnchor(frames, candidates) {
    var xx = 0, xy = 0, yy = 0, xv = 0, yv = 0;
    for (var index = 0; index < candidates.length; index++) {
        var candidate = candidates[index];
        // A baked span already carries each frame's pose, so it contributes no pivot residual.
        if (candidate.bake) continue;
        var start = candidate.start, end = candidate.end, ease = candidate.ease;
        var firstMatrix = frames[start].elements[0].matrix, lastMatrix = frames[end].elements[0].matrix;
        for (var fitFrame = start + 1; fitFrame < end; fitFrame++) {
            var fitElement = frames[fitFrame] && frames[fitFrame].elements.length === 1 && frames[fitFrame].elements[0];
            var fit = fitElement && groupTransform(fitElement.matrix);
            if (!fit) return { reason: "skew" };
            var fitT = (fitFrame - start) / (end - start), fitEased = fitT + ease / 100 * fitT * (1 - fitT);
            var ax = fitElement.matrix.a - (1 - fitEased) * firstMatrix.a - fitEased * lastMatrix.a;
            var ac = fitElement.matrix.c - (1 - fitEased) * firstMatrix.c - fitEased * lastMatrix.c;
            var ab = fitElement.matrix.b - (1 - fitEased) * firstMatrix.b - fitEased * lastMatrix.b;
            var ad = fitElement.matrix.d - (1 - fitEased) * firstMatrix.d - fitEased * lastMatrix.d;
            var bx = (1 - fitEased) * candidate.first.tx + fitEased * candidate.last.tx - fit.tx;
            var by = (1 - fitEased) * candidate.first.ty + fitEased * candidate.last.ty - fit.ty;
            xx += ax * ax + ab * ab;
            xy += ax * ac + ab * ad;
            yy += ac * ac + ad * ad;
            xv += ax * bx + ab * by;
            yv += ac * bx + ad * by;
        }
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
    return { x: anchorX, y: anchorY };
}
/**
 * Verifies one span against the layer's shared pivot and stores its endpoint world positions.
 * @param frames Converted layer frames.
 * @param candidate Group span with validated endpoints.
 * @param anchorX Shared pivot x.
 * @param anchorY Shared pivot y.
 * @returns Fallback with detail, or null when the span fits.
 */
function groupVerifySpan(frames, candidate, anchorX, anchorY) {
    var start = candidate.start, end = candidate.end, ease = candidate.ease;
    var first = candidate.first, last = candidate.last, total = last.rotation - first.rotation;
    var fallback = null;
    var maxima = { position: { error: 0 }, scale: { error: 0 }, rotation: { error: 0 } };
    var matrices = [];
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
        var rotation = first.rotation + eased * total;
        var sx = first.sx + eased * (last.sx - first.sx);
        var sy = first.sy + eased * (last.sy - first.sy);
        var positionActual = { tx: element.matrix.tx + element.matrix.a * anchorX + element.matrix.c * anchorY,
            ty: element.matrix.ty + element.matrix.b * anchorX + element.matrix.d * anchorY };
        // Rotation is compared mod 360, so a >180-degree change between frames, or a span with
        // no mid frames, cannot confirm direction or turn count; those rest on the probed
        // formulas in docs/animate-quirks.md.
        var errors = groupChannelErrors(actual, { rotation: rotation, sx: sx, sy: sy },
            Math.sqrt(Math.pow(tx - positionActual.tx, 2) + Math.pow(ty - positionActual.ty, 2)));
        var candidates = { tx: tx, ty: ty, rotation: rotation, sx: sx, sy: sy };
        for (var channelIndex = 0; channelIndex < GROUP_CHANNELS.length; channelIndex++) {
            var channel = GROUP_CHANNELS[channelIndex][0], tolerance = GROUP_CHANNELS[channelIndex][1];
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
            for (var channelIndex = 0; channelIndex < GROUP_CHANNELS.length; channelIndex++) {
                if (GROUP_CHANNELS[channelIndex][0] === name) tolerance = GROUP_CHANNELS[channelIndex][1];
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
            ";start=" + first.tx + "," + first.ty + "," + first.rotation + "," +
            first.sx + "," + first.sy + ";end=" + last.tx + "," +
            last.ty + "," + last.rotation + "," + last.sx + "," +
            last.sy + ";frames=" + frameDetails.join(";") };
    }
    first.worldX = firstWorld.x;
    first.worldY = firstWorld.y;
    last.worldX = lastWorld.x;
    last.worldY = lastWorld.y;
    return null;
}
/**
 * Checks that two adjacent spans share one endpoint pose.
 * The converter collapses their shared key only when both G-row endpoints agree within the group
 * tolerances; position is the endpoint translation, scale is 1 % of at least 1, and rotation is
 * the shortest unwrapped difference (a whole-turn shift is the same pose). The check runs before
 * the pivot fit so a changed shared-frame read cannot hide inside a fit failure.
 * @param previous Earlier span.
 * @param next Following span starting at previous.end.
 * @returns True when the shared frame agrees.
 */
function adjacentSpansAgree(previous, next) {
    if (Math.abs(previous.last.tx - next.first.tx) > GROUP_POSITION_TOLERANCE ||
        Math.abs(previous.last.ty - next.first.ty) > GROUP_POSITION_TOLERANCE) return false;
    if (Math.abs(previous.last.sx - next.first.sx) > GROUP_SCALE_TOLERANCE * Math.max(1, Math.abs(next.first.sx)) ||
        Math.abs(previous.last.sy - next.first.sy) > GROUP_SCALE_TOLERANCE * Math.max(1, Math.abs(next.first.sy))) return false;
    return Math.abs(positiveModulo(previous.last.rotation - next.first.rotation + 180) - 180) <= GROUP_ROTATION_TOLERANCE;
}
/**
 * Reads one hold run: frames outside the spans whose content is internally constant.
 * Each frame must hold one eligible item with no color effect and a decomposable matrix, agree
 * with the run's first frame, and (for the caller's implicit hold) stay within tolerance of the
 * neighbouring span pose. One scan checks both distances so two half-tolerance drifts cannot add
 * up to a wrong held pose.
 * @param frames Converted stage-layer frames.
 * @param first First frame index (inclusive).
 * @param last Last frame index (inclusive).
 * @param itemName Library item name the frames must keep.
 * @param multiFrame Whether the target is an admitted multi-frame instance row.
 * @param defaultPose Decomposed pose of the neighbouring span endpoint.
 * @param allowAlpha Whether an alpha color effect may sit in the run (an alpha-keyed MovieClip
 *     carries its fade on the instance's O rows, so the hold stays a transform key).
 * @returns The run's first-frame pose/matrix and whether every frame matches the span pose, or
 *     the first frame that breaks the run.
 */
function readHoldRun(frames, first, last, itemName, multiFrame, defaultPose, allowAlpha) {
    var expected = null, expectedMatrix = null, matchesDefault = true;
    for (var frameIndex = first; frameIndex <= last; frameIndex++) {
        var frame = frames[frameIndex];
        var element = frame && frame.elements.length === 1 && frame.elements[0];
        var item = element && element.libraryItem;
        if (!item || item.name !== itemName || !groupTargetFits(item, multiFrame)) return { fail: frameIndex };
        if (element.colorMode && element.colorMode !== "none" &&
            !(allowAlpha && element.colorMode === "alpha")) return { fail: frameIndex };
        var actual = groupTransform(element.matrix);
        if (!actual) return { fail: frameIndex };
        if (!holdPosesAgree(actual, defaultPose)) matchesDefault = false;
        if (!expected) {
            expected = actual;
            expectedMatrix = element.matrix;
            continue;
        }
        if (!holdPosesAgree(actual, expected)) return { fail: frameIndex };
    }
    return { transform: expected, matrix: expectedMatrix, matchesDefault: matchesDefault };
}
/**
 * Tells whether two decomposed poses agree within the group tolerances.
 * @param actual Decomposed actual transform.
 * @param expected Decomposed expected transform.
 * @returns True when position, scale and rotation agree.
 */
function holdPosesAgree(actual, expected) {
    var errors = groupChannelErrors(actual, expected,
        Math.sqrt(Math.pow(actual.tx - expected.tx, 2) + Math.pow(actual.ty - expected.ty, 2)));
    for (var channelIndex = 0; channelIndex < GROUP_CHANNELS.length; channelIndex++) {
        if (errors[GROUP_CHANNELS[channelIndex][0]] > GROUP_CHANNELS[channelIndex][1]) return false;
    }
    return true;
}
/**
 * Commits one scope layer's candidate group spans when they can share one Lottie group.
 * A group holds one static symbol and one pivot, so every tween on the layer must be a
 * candidate, the pivot is fitted across the whole layer, and every frame outside the spans is a
 * constant hold run. A layer of non-rotating instance spans needs no pivot fit
 * (the origin is exact). Frames outside the spans are suppressed so the layer emits one local
 * shape row (or one instance row when the target is a nested symbol). A candidate marked `bake`
 * instead writes its converted pose as one degenerate hold row per frame, which is what an
 * end-key swap span uses when no ease can express its shortened curve.
 * @param state Span maps owned by export-lottie.jsfl (`groupSpans`, `groupStarts`, `groupSuppress`).
 * @param scope Library item name, or an empty string for the main timeline.
 * @param layerFrames Converted scope-layer frames.
 * @param layerIndex Zero-based scope layer index.
 * @param candidates Group spans that passed the per-span check, in frame order.
 * @param tweenCount Tween spans intersecting the export range on this layer.
 * @param from First exported frame index.
 * @param to Last exported frame index.
 * @returns Null when committed, else the bake reason (with a detail when it is a fit failure).
 */
function commitGroupSpans(state, scope, layerFrames, layerIndex, candidates, tweenCount, from, to) {
    // One Lottie layer carries either a group transform or baked path keys, never both.
    if (candidates.length !== tweenCount) return "classic;group=span-count:" + candidates.length + "/" + tweenCount;
    var itemName = candidates[0].item;
    // A layer of non-rotating instance spans has no rotation to fit a pivot from. Its eased
    // position stays linear in the anchor, so the origin is exact and no joint fit is needed.
    var everyInstanceTarget = true;
    for (var targetIndex = 0; targetIndex < candidates.length; targetIndex++) {
        if (!candidates[targetIndex].instanceTarget) everyInstanceTarget = false;
    }
    // A hold run must be internally constant, but it may sit at any distance from the neighbouring
    // span: a frame range around the spans that agrees with itself becomes an explicit hold key, and
    // only a run that moves, changes item, carries a color effect or has a skewed matrix bakes.
    var holdKeys = [];
    /**
     * Validates one hold run and records its explicit key when the span-pose hold is not accurate.
     * @param holdFirst First hold frame.
     * @param holdLast Last hold frame.
     * @param multiFrame Whether the neighbouring target is an admitted multi-frame instance row.
     * @param defaultPose Span endpoint pose the implicit hold would use.
     * @param allowAlpha Whether the neighbouring span is an alpha-keyed MovieClip row.
     * @param kind Diagnostic kind (`lead`, `gap` or `tail`).
     * @returns Null when handled, else the bake reason.
     */
    function recordHold(holdFirst, holdLast, multiFrame, defaultPose, allowAlpha, kind) {
        var run = readHoldRun(layerFrames, holdFirst, holdLast, itemName, multiFrame, defaultPose, allowAlpha);
        if (run.fail !== undefined) return "classic;group=hold:" + kind + "@" + (run.fail + 1);
        if (!run.matchesDefault) {
            holdKeys.push({ frame: holdFirst, matrix: run.matrix, transform: run.transform });
        }
        return null;
    }
    for (var index = 0; index < candidates.length; index++) {
        var candidate = candidates[index];
        if (candidate.item !== itemName) return "classic;group=item";
        // The previous span's terminal keyframe carries the span end pose; the hold starts after it.
        var holdFirst = index === 0 ? from : candidates[index - 1].end + 1;
        var holdLast = candidate.start - 1;
        if (holdFirst <= holdLast) {
            var defaultPose = index === 0 ? candidate.first : candidates[index - 1].last;
            var failure = recordHold(holdFirst, holdLast, candidate.multiFrame === true, defaultPose,
                candidate.alphaMovieClip === true, index === 0 ? "lead" : "gap");
            if (failure) return failure;
        }
    }
    var lastSpan = candidates[candidates.length - 1];
    // Only an end-keyframe item swap ends the group early; every other layer covers the whole range.
    var coverageEnd = lastSpan.endSwap ? lastSpan.end : to;
    var tailFirst = lastSpan.end + 1;
    if (tailFirst <= coverageEnd) {
        var tailFailure = recordHold(tailFirst, coverageEnd, lastSpan.multiFrame === true, lastSpan.last,
            lastSpan.alphaMovieClip === true, "tail");
        if (tailFailure) return tailFailure;
    }
    // Adjacent spans share one keyframe; the converter collapses that key only when both
    // endpoint poses agree. Reject the layer before the pivot fit so the wire rows cannot disagree.
    for (var adjacentIndex = 1; adjacentIndex < candidates.length; adjacentIndex++) {
        var previousSpan = candidates[adjacentIndex - 1], nextSpan = candidates[adjacentIndex];
        if (previousSpan.end === nextSpan.start && !adjacentSpansAgree(previousSpan, nextSpan)) {
            return "classic;group=adjacent";
        }
    }
    var anchor = everyInstanceTarget ? { x: 0, y: 0 } : groupJointAnchor(layerFrames, candidates);
    if (anchor.reason) return anchor;
    for (var verifyIndex = 0; verifyIndex < candidates.length; verifyIndex++) {
        // A baked span carries its converted pose per frame, so there is no eased segment to fit.
        if (candidates[verifyIndex].bake) continue;
        var failure = groupVerifySpan(layerFrames, candidates[verifyIndex], anchor.x, anchor.y);
        if (failure) {
            // Name the span that missed its eased segment: the caller may replace only that span
            // with per-frame holds, so it must tell this failure from the layer's other failures.
            candidates[verifyIndex].fitFailure = failure;
            return failure;
        }
    }
    /**
     * Builds one degenerate span from a pose; a start == end row is an explicit hold key.
     * @param pose Baked or hold-run pose with its matrix.
     * @returns Group-span record the G row and converter consume.
     */
    function holdSpan(pose) {
        var first = { tx: pose.transform.tx, ty: pose.transform.ty, rotation: pose.transform.rotation,
            sx: pose.transform.sx, sy: pose.transform.sy,
            worldX: pose.matrix.tx + pose.matrix.a * anchor.x + pose.matrix.c * anchor.y,
            worldY: pose.matrix.ty + pose.matrix.b * anchor.x + pose.matrix.d * anchor.y };
        return { layer: layerIndex, start: pose.frame, end: pose.frame, ease: 0,
            first: first, last: first, item: itemName, symbolType: "", instanceTarget: false,
            multiFrame: false, anchorX: anchor.x, anchorY: anchor.y, readFrame: from, scope: scope };
    }
    for (var commitIndex = 0; commitIndex < candidates.length; commitIndex++) {
        var span = candidates[commitIndex];
        span.anchorX = anchor.x;
        span.anchorY = anchor.y;
        span.readFrame = from;
        span.scope = scope;
        span.coverageEnd = coverageEnd;
        if (span.bake) {
            // Each old frame becomes its own hold key on the item's instance row; frame N belongs
            // to the new item, so only the exported frames of this span are written. A frame a
            // neighbouring real span already keys cannot hold again (the converter refuses a hold
            // inside a span), and that endpoint pose already covers it.
            for (var poseIndex = 0; poseIndex < span.bake.length; poseIndex++) {
                var pose = span.bake[poseIndex];
                if (pose.frame < from || pose.frame > to) continue;
                var covered = false;
                for (var coverIndex = 0; coverIndex < candidates.length; coverIndex++) {
                    var coverSpan = candidates[coverIndex];
                    if (coverSpan === span || coverSpan.bake) continue;
                    if (coverSpan.start <= pose.frame && pose.frame <= coverSpan.end) {
                        covered = true;
                        break;
                    }
                }
                if (covered) continue;
                var bakedHold = holdSpan(pose);
                // The row scanner picks the first stored span's coverage end and target type.
                bakedHold.coverageEnd = coverageEnd;
                bakedHold.symbolType = span.symbolType;
                bakedHold.instanceTarget = true;
                bakedHold.multiFrame = span.multiFrame === true;
                // A cancelled group omits these frames as movieclip-alpha, like a real candidate.
                bakedHold.alphaMovieClip = true;
                bakedHold.endSwap = span.endSwap === true;
                state.groupSpans.push(bakedHold);
            }
            continue;
        }
        state.groupSpans.push(span);
    }
    // A hold is a degenerate span (start == end): the G row carries its pivot world position and
    // the converter turns it into a plain key. It follows the real spans so layer scans see them first.
    for (var holdIndex = 0; holdIndex < holdKeys.length; holdIndex++) {
        state.groupSpans.push(holdSpan(holdKeys[holdIndex]));
    }
    state.groupStarts[bakeKey(scope, layerIndex, from)] = true;
    for (var suppressFrame = from + 1; suppressFrame <= coverageEnd; suppressFrame++) {
        state.groupSuppress[bakeKey(scope, layerIndex, suppressFrame)] = true;
    }
    return null;
}
/**
 * Prefixes a scope name for a plain-object map, so a Library name like "constructor" cannot
 * collide with Object.prototype.
 * @param scope Library item name, or an empty string for the main timeline.
 * @returns Map key for the scope.
 */
function scopeMapKey(scope) {
    return "$" + scope;
}
/**
 * Turns a committed group layer back into baked output after extraction proved it unsafe.
 * The caller re-runs extraction so the layer reads world coordinates at every frame.
 * @param state Span maps owned by export-lottie.jsfl (`groupSpans`, `groupStarts`, `groupSuppress`,
 *     `groupSlots`, `bakeResults`) plus the exported frame range.
 * @param scope Library item name, or an empty string for the main timeline.
 * @param layerIndex Zero-based scope layer index.
 * @param detail Detail token for the classic diagnostic (`slot-drift` or `slot-geometry`).
 * @param from First exported scope frame index.
 * @param to Last exported scope frame index.
 * @returns Nothing.
 */
function cancelGroupLayer(state, scope, layerIndex, detail, from, to) {
    var reason = "classic;group=" + detail;
    for (var groupIndex = state.groupSpans.length - 1; groupIndex >= 0; groupIndex--) {
        var span = state.groupSpans[groupIndex];
        if (span.scope !== scope || span.layer !== layerIndex) continue;
        // An end-swap span owns frame N-1 too (its stored end is N-1, and frame N is the new item).
        var spanLimit = span.end + (span.endSwap ? 1 : 0);
        for (var spanFrame = span.start; spanFrame < spanLimit; spanFrame++) {
            state.bakeResults[bakeKey(scope, layerIndex, spanFrame)] =
                span.alphaMovieClip ? "movieclip-alpha" : reason;
        }
        state.groupSpans.splice(groupIndex, 1);
    }
    for (var frameIndex = from; frameIndex <= to; frameIndex++) {
        delete state.groupStarts[bakeKey(scope, layerIndex, frameIndex)];
        delete state.groupSuppress[bakeKey(scope, layerIndex, frameIndex)];
    }
    // The canceled layer's slot record is rebuilt by the extraction re-run, which resets
    // groupSlots[scopeMapKey(scope)] before re-reading the layer.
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
