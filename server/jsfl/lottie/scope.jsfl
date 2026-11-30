// @requires lottie/tween-group
/**
 * Tells whether one scope wire key names the stage.
 * @param scopeKey Scope wire key.
 * @returns True for the main timeline, false for a symbol definition.
 */
function isStageScope(scopeKey) {
    return scopeKey === "";
}

/**
 * Returns the layer that holds a scope layer index.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param scopeKey Scope wire key.
 * @param layerIndex Zero-based scope layer index.
 * @returns Animate layer.
 */
function layerFor(state, scopeKey, layerIndex) {
    var scopeTimelines = state.scopeTimelines, timeline = state.timeline;
    return (scopeTimelines[scopeMapKey(scopeKey)] || timeline).layers[layerIndex];
}

/**
 * Returns the first exported frame of the scope being read.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param scopeKey Scope wire key.
 * @returns First zero-based frame.
 */
function fromFor(state, scopeKey) {
    var firstFrame = state.firstFrame, scopeBounds = state.scopeBounds;
    var scope = scopeBounds[scopeMapKey(scopeKey)];
    return scope ? scope.from : firstFrame;
}

/**
 * Returns the last exported frame of the scope being read.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param scopeKey Scope wire key.
 * @returns Last zero-based frame.
 */
function toFor(state, scopeKey) {
    var lastFrame = state.lastFrame, scopeBounds = state.scopeBounds;
    var scope = scopeBounds[scopeMapKey(scopeKey)];
    return scope ? scope.to : lastFrame;
}
