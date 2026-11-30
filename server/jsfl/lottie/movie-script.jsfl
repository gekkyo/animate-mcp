/**
 * Simulates a MovieClip's playheads for one run's displayed frames with a single pass from the
 * exposure start. Runtime semantics measured on AIR 51.3.1 (`adl`, docs/animate-quirks.md): a
 * keyframe's statements run in order, a goto sets the pending frame and its play state (the last goto
 * wins, and a later stop()/play() in the same script does not override it), the target keyframe's
 * statements then run, and a goto to the frame already playing does not re-enter it (only the last
 * goto on a keyframe takes effect, and an intermediate target's script never runs). Goto cycles are
 * detected here, before playback, so the whole symbol falls back instead of switching modes
 * mid-playhead.
 * @param symbolTimeline MovieClip timeline.
 * @param elapsedFrame First elapsed frame of the run (frames since the instance appeared).
 * @param count Number of consecutive elapsed frames to simulate.
 * @param itemKey Library item key for one-export script parsing cache.
 * @param movieScriptPlans Cache for parsed plans keyed by Library item.
 * @param isCanvas True for an HTML5 Canvas document, where a numeric goto is zero-based.
 * @returns Inner frame per elapsed frame, or frame-script when a statement/target/cycle is unsupported.
 */
function movieScriptFrames(symbolTimeline, elapsedFrame, count, itemKey, movieScriptPlans, isCanvas) {
    var length = symbolTimeline.frameCount || 1;
    var plan = movieScriptPlans[itemKey];
    var scripts = null;
    /**
     * Applies one keyframe's statements to a playback state. Only the last goto on a keyframe takes
     * effect (the AIR probe saw the intermediate target's script never run), so a path of more than
     * one frame per step cannot do better than the depth bound below.
     * @param frameIndex Zero-based keyframe whose statements run.
     * @param state Playback position and play flag, updated in place.
     * @param depth Goto nesting depth, bounded by the symbol length to detect cycles.
     * @returns True when the depth bound tripped (a goto cycle), so the symbol falls back.
     */
    function applyStatements(frameIndex, state, depth) {
        if (depth > length) return true;
        var commands = scripts[frameIndex] || [];
        var target = -1;
        var targetPlaying = state.playing;
        for (var commandIndex = 0; commandIndex < commands.length; commandIndex++) {
            var command = commands[commandIndex];
            if (command.action === "stop" || command.action === "play") {
                // The runtime commits a pending goto's play state, so a later stop()/play() here does
                // not override it; without a goto it applies normally.
                if (target < 0) state.playing = command.action === "play";
                continue;
            }
            target = command.target;
            targetPlaying = command.action === "gotoAndPlay";
        }
        if (target >= 0 && target !== frameIndex) {
            // The target keyframe's statements run after this keyframe's, then its goto state commits.
            var next = { current: target, playing: targetPlaying };
            if (applyStatements(target, next, depth + 1)) return true;
            state.current = next.current;
            state.playing = next.playing;
        } else if (target >= 0) {
            // A goto to the frame already playing does not re-enter it, so its script does not re-run.
            state.playing = targetPlaying;
        }
        return false;
    }
    if (!plan) {
        scripts = [];
        // Parse every keyframe before playback so an unreachable unsupported statement still falls back for the whole symbol.
        for (var layerIndex = 0; layerIndex < symbolTimeline.layers.length; layerIndex++) {
            var frames = symbolTimeline.layers[layerIndex].frames;
            for (var scriptFrame = 0; scriptFrame < frames.length; scriptFrame++) {
                var frame = frames[scriptFrame];
                if (!frame || frame.startFrame !== scriptFrame || !frame.actionScript) continue;
                var source = String(frame.actionScript)
                    .replace(/\/\*[\s\S]*?\*\//g, "")
                    .replace(/\/\/[^\r\n]*/g, "");
                while (/\S/.test(source)) {
                    var statement = /^\s*(?:this\.)?(stop|play|gotoAndPlay|gotoAndStop)\s*\(\s*(?:([0-9]+)|"([^"\\]*)"|'([^'\\]*)')?\s*\)[ \t]*(?:;|\r?\n|$)/.exec(source);
                    if (!statement) return movieScriptPlans[itemKey] = { kind: "frame-script" };
                    source = source.slice(statement[0].length);
                    var action = statement[1];
                    // Animate's engine returns "" (not undefined) for unmatched groups; test truthiness.
                    var hasArgument = !!(statement[2] || statement[3] || statement[4]);
                    if ((action === "stop" || action === "play") ? hasArgument : !hasArgument) {
                        return movieScriptPlans[itemKey] = { kind: "frame-script" };
                    }
                    var target = -1;
                    if (action === "gotoAndPlay" || action === "gotoAndStop") {
                        if (statement[2]) {
                            // AS3 frame numbers start at 1; the published Canvas runtime (CreateJS) starts at 0.
                            target = Number(statement[2]) - (isCanvas ? 0 : 1);
                        } else {
                            var label = statement[3] || statement[4];
                            for (var labelLayer = 0; labelLayer < symbolTimeline.layers.length; labelLayer++) {
                                var labelFrames = symbolTimeline.layers[labelLayer].frames;
                                for (var labelFrame = 0; labelFrame < labelFrames.length; labelFrame++) {
                                    if (labelFrames[labelFrame] && labelFrames[labelFrame].startFrame === labelFrame &&
                                        labelFrames[labelFrame].labelType === "name" && labelFrames[labelFrame].name === label) {
                                        target = labelFrame;
                                        break;
                                    }
                                }
                                if (target >= 0) break;
                            }
                        }
                        if (!isFinite(target) || target < 0 || target >= length) {
                            return movieScriptPlans[itemKey] = { kind: "frame-script" };
                        }
                    }
                    (scripts[scriptFrame] || (scripts[scriptFrame] = [])).push({ action: action, target: target });
                }
            }
        }
        // A cycle can run through statements a per-keyframe jump map does not follow, so dry-run every
        // keyframe once here: a fallback must apply to the whole symbol before any playhead is written.
        for (var startFrame = 0; startFrame < length; startFrame++) {
            if (applyStatements(startFrame, { current: startFrame, playing: true }, 0)) {
                return movieScriptPlans[itemKey] = { kind: "frame-script" };
            }
        }
        plan = movieScriptPlans[itemKey] = { scripts: scripts };
    }
    if (plan.kind) return plan;
    scripts = plan.scripts;
    // A sparse per-frame statement list: any entry makes scripts.length non-zero.
    if (!scripts.length) {
        // A script-free clip is the plain runtime loop: (elapsed + offset) % length. Return without
        // walking one tick per elapsed frame; the loop below computes the same values.
        var simpleFrames = [];
        for (var simpleOffset = 0; simpleOffset < count; simpleOffset++) {
            simpleFrames.push((elapsedFrame + simpleOffset) % length);
        }
        return { frames: simpleFrames };
    }
    var current = 0;
    var playing = true;
    var playheads = [];
    var lastTick = elapsedFrame + count - 1;
    for (var tick = 0; tick <= lastTick; tick++) {
        var entered = tick === 0;
        if (tick > 0 && playing) {
            current = (current + 1) % length;
            entered = true;
        }
        if (entered) {
            // The plan-time dry run already rejected every cycle, so the result is not needed here.
            var state = { current: current, playing: playing };
            applyStatements(current, state, 0);
            current = state.current;
            playing = state.playing;
        }
        if (tick >= elapsedFrame) playheads.push(current);
    }
    return { frames: playheads };
}

/**
 * Simulates a MovieClip playhead from its exposure start through the requested parent frame.
 * Runtime semantics and whole-symbol fallback are described on movieScriptFrames.
 * @param symbolTimeline MovieClip timeline.
 * @param elapsedFrame Frames since the instance appeared in its parent timeline.
 * @param itemKey Library item key for one-export script parsing cache.
 * @param movieScriptPlans Cache for parsed plans keyed by Library item.
 * @param isCanvas True for an HTML5 Canvas document, where a numeric goto is zero-based.
 * @returns Inner frame, or frame-script when a statement/target/cycle is unsupported.
 */
function movieScriptFrame(symbolTimeline, elapsedFrame, itemKey, movieScriptPlans, isCanvas) {
    var playback = movieScriptFrames(symbolTimeline, elapsedFrame, 1, itemKey, movieScriptPlans, isCanvas);
    return playback.kind ? playback : { frame: playback.frames[0] };
}
