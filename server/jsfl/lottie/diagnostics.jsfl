/**
 * Records one diagnostic row.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param frameIndex Zero-based scope frame.
 * @param layerName Layer name.
 * @param kind Diagnostic kind.
 * @param reason Optional reason token (empty for kinds without one).
 */
function diag(state, frameIndex, layerName, kind, reason) {
    var output = state.output;
    // Field order is defined by server/src/tools/lottie/protocol.ts.
    output.push("D|" + frameIndex + "|" + encodeURIComponent(layerName) + "|" + kind + "|" + (reason || ""));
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

/**
 * Reports a tween's bake result and determines whether to skip the frame.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param frame Stage or symbol frame being read.
 * @param key Bake lookup key for the frame.
 * @param frameIndex Zero-based output frame.
 * @param layerName Output layer name.
 * @param allowCurveSuppression Whether a fully curved Motion span may drop its bake diagnostic.
 * @returns True if the tween could not be exported.
 */
function skipTweenFrame(state, frame, key, frameIndex, layerName, allowCurveSuppression) {
    var bakeResults = state.bakeResults;
    var outcome = tweenFrameOutcome(state, frame, key, allowCurveSuppression !== false);
    var result = bakeResults[key];
    // A Classic span with an unsupported color mode reports the static color-effect kind.
    if (result === "color-effect") {
        diag(state, frameIndex, layerName, "color-effect");
        return true;
    }
    if (outcome === "baked") {
        // Object results carry a reason (and optional detail); plain strings are the reason itself.
        var bakedReason = result && typeof result === "object"
            ? (result.detail ? result.reason + ";" + result.detail : result.reason)
            : result;
        diag(state, frameIndex, layerName, "tween-baked", bakedReason);
        return false;
    }
    if (outcome !== "omitted") return false;
    noteMotionOmission(state, frame);
    // Motion conversion left property keys and a stale matrix in the Animate probe.
    diag(state, frameIndex, layerName, "tween", result ||
        (frame.tweenType === "motion object"
            ? (state.motionCopyRequired ? "copy-required" : "motion-not-supported")
            : ""));
    return true;
}

/**
 * Classifies one tween frame's bake result.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param frame Frame record.
 * @param key Bake lookup key for the frame.
 * @param allowCurveSuppression Whether a fully curved Motion span may drop its bake diagnostic.
 * @returns "baked" for an informational bake, "omitted" when extraction drops the frame, else "".
 */
function tweenFrameOutcome(state, frame, key, allowCurveSuppression) {
    var bakeResults = state.bakeResults, motionCurveFrameKeys = state.motionCurveFrameKeys;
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
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param frame Frame record.
 * @param key Bake lookup key for the frame.
 * @returns True when the frame stays unexported.
 */
function tweenFrameOmitted(state, frame, key) {
    return tweenFrameOutcome(state, frame, key) === "omitted";
}

/**
 * Records that extraction actually read and omitted one Motion frame, so the first pass can
 * decide whether the disposable copy is needed. Non-tween and baked frames are ignored.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param frame Frame record that was skipped.
 * @returns Nothing.
 */
function noteMotionOmission(state, frame) {
    if (frame && frame.tweenType === "motion object") state.motionOmittedCount++;
}
