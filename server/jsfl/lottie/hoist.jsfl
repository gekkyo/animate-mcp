// @requires lottie/symbol, lottie/diagnostics, lottie/rows
/**
 * Records where each Library item reachable from the stage is placed, so one shared definition is
 * hoisted only when every placement allows it.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Animate symbol instance.
 * @param underMovie Whether an ancestor instance is a MovieClip.
 * @param seen Reached (item, ancestor kind) pairs already walked.
 */
function collectClipReach(state, instance, underMovie, seen) {
    var clipReach = state.clipReach;
    if (!instance || !symbolElement(instance)) return;
    var item = instance.libraryItem;
    if (!item || !item.timeline) return;
    var key = "$" + item.name;
    var reach = clipReach[key] ||
        (clipReach[key] = { graphic: false, movie: false, omitted: false, item: item });
    if (underMovie) reach.movie = true;
    else reach.graphic = true;
    // A color effect omits the whole subtree, so a clip below one must not also render as a row.
    if (instance.colorMode && instance.colorMode !== "none") {
        reach.omitted = true;
        return;
    }
    var visit = key + (underMovie ? "|m" : "|g");
    if (seen[visit]) return;
    seen[visit] = true;
    var symbolTimeline = item.timeline;
    var childUnderMovie = underMovie || instanceBehavior(instance) === SYMBOL_MOVIE_CLIP;
    for (var layerIndex = 0; layerIndex < symbolTimeline.layers.length; layerIndex++) {
        var layer = symbolTimeline.layers[layerIndex];
        if (layer.layerType === "mask" || layer.layerType === "masked") continue;
        for (var frameIndex = 0; frameIndex < symbolTimeline.frameCount; frameIndex++) {
            var frame = layer.frames[frameIndex];
            var elements = frame && frame.elements ? frame.elements : [];
            for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                collectClipReach(state, elements[elementIndex], childUnderMovie, seen);
            }
        }
    }
}

/**
 * Decides which nested MovieClips may become stage rows: every placement below Graphics only, no
 * omitted placement, and a supported item. Others stay flattened and are diagnosed where read.
 * @param state Shared export state owned by export-lottie.jsfl.
 */
function decideHoistedClips(state) {
    var clipReach = state.clipReach, firstFrame = state.firstFrame, hoistPlan = state.hoistPlan,
        lastFrame = state.lastFrame, timeline = state.timeline;
    var seen = {};
    for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
        var layer = timeline.layers[layerIndex];
        if (layer.layerType === "mask" || layer.layerType === "masked") continue;
        for (var frameIndex = firstFrame; frameIndex <= lastFrame && frameIndex < layer.frames.length; frameIndex++) {
            var frame = layer.frames[frameIndex];
            var elements = frame && frame.elements ? frame.elements : [];
            for (var elementIndex = 0; elementIndex < elements.length; elementIndex++) {
                collectClipReach(state, elements[elementIndex], false, seen);
            }
        }
    }
    for (var key in clipReach) {
        var reach = clipReach[key];
        if (!reach.graphic || reach.movie || reach.omitted) continue;
        // The copy's item is the baked one when it exists; the walked item is the same name otherwise.
        var item = libraryItemByName(state, key.slice(1)) || reach.item;
        if (!item || String(item.itemType) !== SYMBOL_MOVIE_CLIP || !symbolEligible(item)) continue;
        hoistPlan[key] = true;
    }
}

/**
 * Walks one stage instance's nested content and records hoist candidates on one stage frame.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param instance Animate symbol instance.
 * @param parentMatrix Composed ancestor matrix, or null.
 * @param elapsed Frames since this instance's exposure began.
 * @param path Placement path below the stage layer.
 * @param layerIndex Stage layer holding the outermost instance.
 * @param layerName Stage layer name.
 * @param records Candidate records for this stage frame.
 * @param matrixOverride Sampled Motion matrix for this instance, or undefined for its own matrix.
 */
function collectHoistFrame(state, instance, parentMatrix, elapsed, path, layerIndex, layerName, records, matrixOverride) {
    var hoistPlan = state.hoistPlan, motionMatrices = state.motionMatrices,
        movieScriptPlans = state.movieScriptPlans;
    var item = instance && instance.libraryItem;
    if (!item || !item.timeline || !symbolElement(instance)) return;
    var symbolType = instanceBehavior(instance);
    if (symbolType !== SYMBOL_GRAPHIC && symbolType !== SYMBOL_MOVIE_CLIP) return;
    if (instance.colorMode && instance.colorMode !== "none") return;
    // A Motion frame's own matrix read stays stale; the sampler's per-frame matrix is authoritative.
    var matrix = composeInstanceMatrix(parentMatrix, matrixOverride || instance.matrix);
    if (!matrix) return;
    // Reading a definition's own frames must see the saved (or baked) timeline, like extraction does.
    refreshItem(state, item);
    var symbolTimeline = item.timeline;
    var playback = symbolFrame(state, instance, elapsed, item, symbolTimeline, movieScriptPlans);
    if (!playback) return;
    var innerFrame = playback.frame;
    for (var innerLayerIndex = 0; innerLayerIndex < symbolTimeline.layers.length; innerLayerIndex++) {
        var innerLayer = symbolTimeline.layers[innerLayerIndex];
        if (innerLayer.layerType === "mask" || innerLayer.layerType === "masked") continue;
        var frame = innerLayer.frames[innerFrame];
        // A frame whose tween extraction omits cannot be hoisted either; a Motion frame leaves
        // the hoist decision (and therefore a clip's playhead origin) uncertain for the range.
        if (frame && tweenFrameOmitted(state, frame, bakeKey(item.name, innerLayerIndex, innerFrame))) {
            if (frame.tweenType === "motion object") {
                state.hoistMotionOmitted = true;
                var innerReason = state.bakeResults[bakeKey(item.name, innerLayerIndex, innerFrame)];
                // A confirmed read failure stays the reason even when an unsupported span was met
                // first; otherwise the first confirmed reason wins.
                if (typeof innerReason === "string" && innerReason && innerReason !== "motion" &&
                    (innerReason === "motion-read-failed" || !state.hoistMotionFailure)) {
                    state.hoistMotionFailure = innerReason;
                }
            }
            continue;
        }
        var elements = frame && frame.elements ? frame.elements : [];
        var frameStart = Number((frame && frame.startFrame) || 0);
        // A Motion span's target matrix comes from the sampler; its element matrix stays stale.
        var childMotion = motionMatrices[bakeKey(item.name, innerLayerIndex, innerFrame)];
        // Reverse order keeps the front element first, so its hoisted row takes the lower slot.
        for (var elementIndex = elements.length - 1; elementIndex >= 0; elementIndex--) {
            var child = elements[elementIndex];
            if (!child || !symbolElement(child) || !child.libraryItem) continue;
            var childType = instanceBehavior(child);
            // The ancestor item joins the path: a keyframe that swaps it starts a new path, so the
            // hoisted clip's appearance (and playhead) does not continue across the swap.
            var childPath = path + "/" + wireName(item.name) + ":" + innerLayerIndex + ":" + elementIndex;
            if (childType === SYMBOL_MOVIE_CLIP) {
                if (hoistPlan["$" + child.libraryItem.name] !== true) continue;
                records.push({
                    path: layerIndex + "|" + childPath,
                    itemName: child.libraryItem.name,
                    item: child.libraryItem,
                    name: String(child.name || child.libraryItem.name),
                    matrix: composeInstanceMatrix(matrix, childMotion || child.matrix),
                    layerIndex: layerIndex,
                    layerName: layerName
                });
            } else if (childType === SYMBOL_GRAPHIC) {
                collectHoistFrame(state, child, matrix, innerFrame - frameStart, childPath, layerIndex, layerName,
                    records, childMotion);
            }
        }
    }
}

/**
 * Lists the hoist paths visible on one stage frame, front to back.
 * Results are cached for the one hoist pass (rule 10): a range that starts inside an appearance
 * walks backwards over the same frames and must not repeat the whole stage walk for every path.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param frameIndex Zero-based stage frame.
 * @returns Hoist records in frame order.
 */
function hoistFrameRecords(state, frameIndex) {
    var hoistRecordCache = state.hoistRecordCache, motionMatrices = state.motionMatrices,
        timeline = state.timeline;
    if (hoistRecordCache[frameIndex]) return hoistRecordCache[frameIndex];
    timeline.currentFrame = frameIndex;
    var records = [];
    for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
        var layer = timeline.layers[layerIndex];
        if (layer.layerType === "mask" || layer.layerType === "masked") continue;
        var frame = layer.frames[frameIndex];
        // A frame whose tween is omitted cannot host a hoisted clip's ancestor content.
        if (frame && tweenFrameOmitted(state, frame, bakeKey("", layerIndex, frameIndex))) {
            if (frame.tweenType === "motion object") {
                state.hoistMotionOmitted = true;
                var stageReason = state.bakeResults[bakeKey("", layerIndex, frameIndex)];
                // Same precedence as the inner walk: a read failure beats an unsupported channel.
                if (typeof stageReason === "string" && stageReason && stageReason !== "motion" &&
                    (stageReason === "motion-read-failed" || !state.hoistMotionFailure)) {
                    state.hoistMotionFailure = stageReason;
                }
            }
            continue;
        }
        var elements = frame && frame.elements ? frame.elements : [];
        for (var elementIndex = elements.length - 1; elementIndex >= 0; elementIndex--) {
            var element = elements[elementIndex];
            if (!element || !symbolElement(element) || !element.libraryItem) continue;
            // A stage MovieClip's children have a MovieClip ancestor, so they never hoist.
            var symbolType = instanceBehavior(element);
            if (symbolType !== SYMBOL_GRAPHIC) continue;
            // A Motion span on the stage element keeps its own matrix read stale; use the sampler.
            collectHoistFrame(state, element, null, frameIndex - Number(frame.startFrame || 0),
                layerIndex + "|" + elementIndex, layerIndex, String(layer.name || "Layer " + layerIndex), records,
                motionMatrices[bakeKey("", layerIndex, frameIndex)]);
        }
    }
    hoistRecordCache[frameIndex] = records;
    return records;
}

/**
 * Finds the first frame of a hoist path's continuous appearance, walking back past the range start.
 * ADR 0008: a range that starts inside an appearance counts the playhead from that appearance's
 * first visible frame, which can lie before the range; a frame without the path or with another
 * hoisted item ends it.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param path Hoist path key.
 * @param itemName Hoisted clip's Library item name.
 * @param frameIndex First exported frame the path is visible on.
 * @returns Zero-based first frame of the continuous appearance.
 */
function hoistAppearStart(state, path, itemName, frameIndex) {
    var appear = frameIndex;
    while (appear > 0) {
        var records = hoistFrameRecords(state, appear - 1);
        var found = false;
        for (var recordIndex = 0; recordIndex < records.length; recordIndex++) {
            if (records[recordIndex].path === path && records[recordIndex].itemName === itemName) {
                found = true;
                break;
            }
        }
        if (!found) break;
        appear--;
    }
    return appear;
}

/**
 * Collects the hoisted clips' visible runs over the exported stage frames.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param from First exported stage frame.
 * @param to Last exported stage frame.
 */
function collectHoistRuns(state, from, to) {
    var hoistLayerRuns = state.hoistLayerRuns, hoistPlan = state.hoistPlan, hoistRuns = state.hoistRuns,
        plannedSymbols = state.plannedSymbols, timeline = state.timeline;
    // Nothing to hoist: skip the whole walk.
    var hasPlan = false;
    for (var planKey in hoistPlan) {
        hasPlan = true;
        break;
    }
    if (!hasPlan) return;
    var perPath = {}, layerPathOrder = {}, veto = {}, pathSerial = 0;
    for (var frameIndex = from; frameIndex <= to; frameIndex++) {
        var records = hoistFrameRecords(state, frameIndex);
        for (var recordIndex = 0; recordIndex < records.length; recordIndex++) {
            var record = records[recordIndex];
            // The hoisted item joins the path key: one slot can hold a different clip on later
            // frames, and that clip's appearance must not inherit the previous one's playhead.
            var pathKey = record.path + "|" + record.itemName;
            var entry = perPath[pathKey];
            if (!entry) {
                entry = perPath[pathKey] = {
                    record: record,
                    frames: [],
                    appear: hoistAppearStart(state, record.path, record.itemName, frameIndex),
                    serial: pathSerial++
                };
                // Keep the stacking order the frame that introduces the path shows: insert it before
                // the first already-known path of the same layer that sits behind it here. Records
                // arrive front to back, so a path first seen later can still land in front.
                var layerOrder = layerPathOrder[record.layerIndex] ||
                    (layerPathOrder[record.layerIndex] = []);
                var insertAt = layerOrder.length;
                for (var laterIndex = recordIndex + 1; laterIndex < records.length; laterIndex++) {
                    var laterRecord = records[laterIndex];
                    if (laterRecord.layerIndex !== record.layerIndex) continue;
                    var laterOrder = -1;
                    for (var scanIndex = 0; scanIndex < layerOrder.length; scanIndex++) {
                        if (layerOrder[scanIndex].record.path === laterRecord.path &&
                            layerOrder[scanIndex].record.itemName === laterRecord.itemName) {
                            laterOrder = scanIndex;
                            break;
                        }
                    }
                    if (laterOrder >= 0) {
                        insertAt = laterOrder;
                        break;
                    }
                }
                layerOrder.splice(insertAt, 0, entry);
            }
            // A row needs a usable layer transform and a planned definition; otherwise the clip must
            // keep rendering through the flatten, so it is vetoed instead of silently disappearing.
            if (!instanceMatrixOk(record.matrix) || !plannedSymbols["$" + record.itemName]) {
                veto["$" + record.itemName] = true;
            }
            // The playhead counts from the first frame of a continuous appearance, not from the run:
            // a run split by an ancestor move continues it, a reappearance restarts it.
            if (entry.frames.length && frameIndex !== entry.frames[entry.frames.length - 1].frame + 1) {
                entry.appear = frameIndex;
            }
            entry.frames.push({ frame: frameIndex, matrix: record.matrix, appear: entry.appear });
        }
    }
    // A clip that cannot take a row on any visible frame stays flattened everywhere.
    for (var vetoKey in veto) delete hoistPlan[vetoKey];
    for (var orderLayer = 0; orderLayer < timeline.layers.length; orderLayer++) {
        var layerOrder = layerPathOrder[orderLayer];
        if (!layerOrder) continue;
        for (var orderIndex = 0; orderIndex < layerOrder.length; orderIndex++) {
            var pathEntry = layerOrder[orderIndex];
            if (hoistPlan["$" + pathEntry.record.itemName] !== true) continue;
            var frames = pathEntry.frames, startIndex = 0;
            for (var runIndex = 1; runIndex <= frames.length; runIndex++) {
                var current = runIndex < frames.length ? frames[runIndex] : null;
                if (current && current.frame === frames[runIndex - 1].frame + 1 &&
                    sameHoistMatrix(frames[startIndex].matrix, current.matrix)) {
                    continue;
                }
                var runStart = frames[startIndex].frame;
                hoistRuns.push({
                    itemName: pathEntry.record.itemName,
                    item: pathEntry.record.item,
                    name: pathEntry.record.name,
                    layerIndex: pathEntry.record.layerIndex,
                    layerName: pathEntry.record.layerName,
                    matrix: frames[startIndex].matrix,
                    start: runStart,
                    end: frames[runIndex - 1].frame,
                    elapsed: runStart - frames[startIndex].appear,
                    pathIndex: pathEntry.serial
                });
                var layerRuns = hoistLayerRuns[pathEntry.record.layerIndex] ||
                    (hoistLayerRuns[pathEntry.record.layerIndex] = []);
                layerRuns.push(hoistRuns.length - 1);
                startIndex = runIndex;
            }
        }
    }
    timeline.currentFrame = from;
}

/**
 * Writes one hoisted clip row at the sibling slot it occupies in the stage's stacking order.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param run Hoisted run record.
 * @param slot Stage sibling slot for this frame.
 * @returns Instance record, or null when the row cannot be written.
 */
function emitHoistRun(state, run, slot) {
    var firstFrame = state.firstFrame, hoistPlan = state.hoistPlan;
    var item = libraryItemByName(state, run.itemName) || run.item;
    if (!item) return null;
    try {
        return registerInstance(state, {
            libraryItem: item,
            symbolType: SYMBOL_MOVIE_CLIP,
            name: run.name,
            matrix: run.matrix
        }, "", run.layerIndex, 100000 + run.pathIndex, slot, run.elapsed, run.start - firstFrame,
        run.end - firstFrame + 1, run.layerName);
    } catch (error) {
        if (!error || error.exportKind !== "nested-slot") throw error;
        // The ancestor's stacking moved between frames: drop this clip back to the flatten path.
        delete hoistPlan["$" + run.itemName];
        throw { exportKind: "hoist-slot", layer: run.layerIndex, detail: "hoist-slot" };
    }
}

/**
 * Appends one hoisted clip's row or a slot placeholder for every stage frame of its layer, so the
 * clip occupies a stable sibling slot inside its ancestor layer's stacking band.
 * @param state Shared export state owned by export-lottie.jsfl.
 * @param layerIndex Stage layer holding the ancestor.
 * @param frameIndex Stage frame being read.
 * @param shapes Frame sibling list.
 */
function emitHoistLayerRuns(state, layerIndex, frameIndex, shapes) {
    var hoistLayerRuns = state.hoistLayerRuns, hoistPlan = state.hoistPlan, hoistRuns = state.hoistRuns;
    var runs = hoistLayerRuns[layerIndex];
    if (!runs) return;
    for (var index = 0; index < runs.length; index++) {
        var run = hoistRuns[runs[index]];
        if (hoistPlan["$" + run.itemName] !== true) continue;
        var info = frameIndex >= run.start && frameIndex <= run.end ? emitHoistRun(state, run, shapes.length) : null;
        shapes.push(info ? { instance: info } : { skip: true });
    }
}
