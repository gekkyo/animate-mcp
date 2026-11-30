/**
 * Tells whether a timeline holds a Motion span that the exported frames read, so only those
 * scopes need sampling. Mask and masked layers are included: a mask pair's Motion span is sampled
 * so the mask plan can read its per-frame pose, and that layer writes no drawable row.
 * @param candidateTimeline Timeline to scan.
 * @param from First zero-based frame read, or undefined for the whole timeline.
 * @param to Last zero-based frame read, or undefined for the whole timeline.
 * @returns True for at least one motion object layer frame in the read range.
 */
function timelineHasMotionSpan(candidateTimeline, from, to) {
    if (!candidateTimeline || !candidateTimeline.layers) return false;
    for (var layerIndex = 0; layerIndex < candidateTimeline.layers.length; layerIndex++) {
        var layer = candidateTimeline.layers[layerIndex];
        var frames = layer.frames || [];
        var first = typeof from === "number" ? Math.max(0, from) : 0;
        var last = typeof to === "number" ? Math.min(frames.length - 1, to) : frames.length - 1;
        for (var frameIndex = first; frameIndex <= last; frameIndex++) {
            if (frames[frameIndex] && frames[frameIndex].tweenType === "motion object") return true;
        }
    }
    return false;
}
