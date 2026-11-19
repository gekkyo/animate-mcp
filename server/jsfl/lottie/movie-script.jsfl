/**
 * Simulates a MovieClip playhead from its exposure start through the requested parent frame.
 * @param symbolTimeline MovieClip timeline.
 * @param elapsedFrame Frames since the instance appeared in its parent timeline.
 * @param itemKey Library item key for one-export script parsing cache.
 * @param movieScriptPlans Cache for parsed plans keyed by Library item.
 * @returns Inner frame, or frame-script when a statement/target/cycle is unsupported.
 */
function movieScriptFrame(symbolTimeline, elapsedFrame, itemKey, movieScriptPlans) {
    var length = symbolTimeline.frameCount || 1;
    var plan = movieScriptPlans[itemKey];
    if (!plan) {
        var scripts = [];
        var jump = [];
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
                            target = Number(statement[2]) - 1;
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
                        if (jump[scriptFrame] === undefined) jump[scriptFrame] = target;
                    }
                    (scripts[scriptFrame] || (scripts[scriptFrame] = [])).push({ action: action, target: target });
                }
            }
        }
        for (var startFrame = 0; startFrame < length; startFrame++) {
            var followed = startFrame;
            for (var hop = 0; jump[followed] !== undefined; hop++) {
                if (hop >= length) return movieScriptPlans[itemKey] = { kind: "frame-script" };
                followed = jump[followed];
            }
        }
        plan = movieScriptPlans[itemKey] = { scripts: scripts, jump: jump };
    }
    if (plan.kind) return plan;
    var scripts = plan.scripts;
    var current = 0;
    var playing = true;
    for (var tick = 0; tick <= elapsedFrame; tick++) {
        var entered = tick === 0;
        if (tick > 0 && playing) {
            current = (current + 1) % length;
            entered = true;
        }
        while (entered) {
            entered = false;
            var commands = scripts[current] || [];
            for (var commandIndex = 0; commandIndex < commands.length; commandIndex++) {
                var command = commands[commandIndex];
                var action = command.action;
                if (action === "stop" || action === "play") {
                    playing = action === "play";
                } else {
                    current = command.target;
                    playing = action === "gotoAndPlay";
                    entered = true;
                    break;
                }
            }
        }
    }
    return { frame: current };
}
