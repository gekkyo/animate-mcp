// @requires shared/export-common, lottie/contours, lottie/tween-group, lottie/movie-script, lottie/symbol, lottie/scope, lottie/diagnostics, lottie/motion, lottie/rows, lottie/hoist, lottie/extraction, lottie/tween-bake
(function () {
    // Export-wide state; every lottie/* helper takes it as its first parameter.
    var state = {
        doc: null, timeline: null, originalDoc: null, originalTimeline: null, isCanvas: false,
        originalPathURI: "", originalName: "", originalFrame: 0, originalModified: null,
        targetPathURI: "", platformPath: "", oldFrame: 0, frameCount: 0, firstFrame: 0, lastFrame: 0,
        hasTween: false, sourceDocClass: "", sourceAs3Path: "", skipCopyForSourceLinks: false, needsCopy: false,
        copyURI: null, copyPlatformPath: null, copyDoc: null, activeDocMatches: null,
        // Wire rows: the META row, then every scope's rows appended by extraction.
        output: [], metaRowCount: 0,
        // Tween conversion outcomes and Motion sampling results.
        tweenMovieScriptPlans: {}, tweenItems: {}, bakeResults: {},
        motionMatrices: {}, motionAlphas: {}, classicAlphas: {},
        motionAlphaCurves: {}, motionAlphaCurveFrames: {},
        motionTransformData: {}, motionTransformFrames: {}, motionTransformEmitted: {}, motionCurveFrameKeys: {},
        motionSpanEnds: {}, motionSpanStarts: {}, motionSpanDisabled: {},
        // Extraction-time opacity rows and curve usage, per scope.
        scopeOpacityRows: {}, scopeCurves: {}, scopeCurveSlots: {}, scopeCurveDisabled: {},
        scopeEase: {}, scopeGroups: {}, scopeKeyframes: {},
        groupStarts: {}, groupSuppress: {}, groupSlots: {}, scopeSlots: {}, groupState: null,
        // Symbol definitions the wire may reference, and the ones it does reference.
        plannedSymbols: {}, plannedOrder: [], plannedTween: false, tweenScanned: {},
        nestedDisabled: {}, symbolBoundsCache: {}, instancePlacements: {}, compactContent: {},
        usedSymbols: {}, usedOrder: [],
        // Rows and origin walks already written in the current scope attempt.
        emittedInstances: {}, instanceOrigins: {},
        enteredSymbolItems: {}, movieScriptPlans: {},
        // Hoisted nested MovieClips: plan, visible runs and the per-frame record cache.
        clipReach: {}, hoistPlan: {}, hoistRuns: [], hoistLayerRuns: {}, hoistRecordCache: {},
        // Frame range and timeline of each extracted scope, keyed by scopeMapKey.
        scopeBounds: {}, scopeTimelines: {}
    };
    state.doc = fl.getDocumentDOM();
    if (!state.doc) {
        throw new Error("No active Animate document.");
    }
    state.isCanvas = state.doc.type === "htmlcanvas";
    state.originalDoc = state.doc;
    state.originalPathURI = state.doc.pathURI;
    state.originalName = state.doc.name;
    state.originalTimeline = state.doc.getTimeline();
    state.originalFrame = state.originalTimeline.currentFrame;
    state.targetPathURI = state.originalPathURI;
    if (!state.targetPathURI && !__allowUnsaved) {
        throw new Error("Save the active document before exporting Lottie.");
    }
    if (!fl.getDocumentDOM() || fl.getDocumentDOM().pathURI !== state.targetPathURI) {
        throw new Error("The active document changed before Lottie export started.");
    }
    // Library JSFL never reads the active document, so extraction asks the entry to compare it.
    state.activeDocMatches = function () {
        var active = fl.getDocumentDOM();
        return !!active && active.pathURI === state.targetPathURI;
    };
    state.platformPath = state.targetPathURI ? FLfile.uriToPlatformPath(state.targetPathURI) : "";
    state.timeline = state.doc.getTimeline();
    state.oldFrame = state.timeline.currentFrame;
    var layerIndex;
    for (layerIndex = 0; layerIndex < state.timeline.layers.length; layerIndex++) {
        if (state.timeline.layers[layerIndex].frames.length > state.frameCount) {
            state.frameCount = state.timeline.layers[layerIndex].frames.length;
        }
    }
    state.firstFrame = __startFrame === null ? 0 : __startFrame - 1;
    state.lastFrame = __endFrame === null ? state.frameCount - 1 : __endFrame - 1;
    if (state.firstFrame < 0 || state.firstFrame >= state.frameCount) {
        throw new Error("startFrame exceeds the timeline frame count (" + state.frameCount + ").");
    }
    if (state.lastFrame < 0 || state.lastFrame >= state.frameCount) {
        throw new Error("endFrame exceeds the timeline frame count (" + state.frameCount + ").");
    }
    if (state.lastFrame < state.firstFrame) {
        throw new Error("startFrame must be less than or equal to endFrame.");
    }
    if (state.lastFrame - state.firstFrame + 1 > 240) {
        throw new Error("Lottie export is limited to 240 frames per call.");
    }
    // Per-scope transform spans mutated by the shared group helpers (lottie/tween-group.jsfl).
    state.groupState = { groupSpans: [], groupStarts: state.groupStarts, groupSuppress: state.groupSuppress,
        groupSlots: state.groupSlots, bakeResults: state.bakeResults,
        firstFrame: state.firstFrame, lastFrame: state.lastFrame };
    planStageSymbols(state, state.timeline, state.firstFrame, state.lastFrame);
    state.hasTween = hasTweenInRange(state, state.timeline, state.firstFrame, state.lastFrame) ||
        state.plannedTween;
    // A temp copy can lose relative AS3 dependencies; a sibling copy can lose sound source links.
    // HTML5 Canvas documents do not expose the AS3-only members; treat them as having none.
    try {
        state.sourceDocClass = state.doc.docClass || "";
        state.sourceAs3Path = state.doc.as3SourcePath || "";
    } catch (sourceError) {
        state.sourceDocClass = "";
        state.sourceAs3Path = "";
    }
    state.skipCopyForSourceLinks = state.hasTween && state.originalPathURI &&
        (state.sourceDocClass || state.sourceAs3Path);
    state.needsCopy = state.hasTween && state.originalPathURI && !state.skipCopyForSourceLinks;
    if (state.needsCopy) {
        if (typeof state.originalDoc.isModified !== "function") {
            throw new Error("Animate cannot report unsaved edits; cannot export a tween span safely.");
        }
        state.originalModified = state.originalDoc.isModified();
        if (state.originalModified === true) {
            throw new Error("The document has a tween span and unsaved edits; save and run again before exporting Lottie.");
        }
    }
    /**
     * Samples supported Motion spans on the stage and in planned symbol timelines that hold one.
     * @param state Shared export state.
     * @returns Nothing.
     */
    function sampleMotionTweens(state) {
        var stageState = saveTimelineProbe(state.timeline);
        try {
            sampleMotionSpans(state, state.timeline, "", state.firstFrame, state.lastFrame);
            for (var itemIndex = 0; itemIndex < state.plannedOrder.length; itemIndex++) {
                var entry = state.plannedOrder[itemIndex];
                if (!timelineHasMotionSpan(entry.item && entry.item.timeline)) continue;
                state.doc.library.editItem(entry.name);
                try {
                    var innerTimeline = state.doc.getTimeline();
                    sampleMotionSpans(state, innerTimeline, entry.name, 0, innerTimeline.frameCount - 1);
                } finally {
                    state.doc.exitEditMode();
                }
            }
        } finally {
            restoreTimelineProbe(state.timeline, stageState);
        }
    }
    /**
     * Bakes tweens on the copy's main timeline and in every Library item that owns a reachable tween.
     * @param state Shared export state.
     * @returns Nothing.
     */
    function bakeTweens(state) {
        bakeSpans(state, state.timeline, "", state.firstFrame, state.lastFrame);
        for (var itemKey in state.tweenItems) {
            state.doc.library.editItem(state.tweenItems[itemKey]);
            try {
                var innerTimeline = state.doc.getTimeline();
                bakeSpans(state, innerTimeline, state.tweenItems[itemKey], 0, innerTimeline.frameCount - 1);
            } finally {
                state.doc.exitEditMode();
            }
        }
    }
    /**
     * Closes only the export copy, removes its file, and verifies the source remains active.
     * @param state Shared export state.
     * @returns Nothing.
     */
    function cleanupCopy(state) {
        if (state.copyDoc) {
            if (FLfile.uriToPlatformPath(state.copyDoc.pathURI) !== state.copyPlatformPath) {
                throw new Error("Refusing to close a document other than the disposable Lottie copy.");
            }
            state.copyDoc.close(false);
            state.copyDoc = null;
        }
        if (state.copyURI && FLfile.exists(state.copyURI)) {
            FLfile.remove(state.copyURI);
            if (FLfile.exists(state.copyURI)) throw new Error("Could not delete the disposable Lottie copy.");
        }
        if (fl.getDocumentDOM() !== state.originalDoc || state.originalDoc.pathURI !== state.originalPathURI ||
            state.originalTimeline.currentFrame !== state.originalFrame ||
            (state.originalModified !== null && state.originalDoc.isModified() !== state.originalModified)) {
            throw new Error("Lottie export changed the original document state.");
        }
    }
    // Motion spans sample live properties; with a copy they run on the copy, so the original document
    // is never entered or selected (its isModified/frame must match the pre-export fingerprint).
    if (state.needsCopy) {
        if (typeof FLfile.exists !== "function" || typeof FLfile.remove !== "function" ||
            typeof FLfile.uriToPlatformPath !== "function" || typeof FLfile.platformPathToURI !== "function" ||
            typeof state.doc.saveAsCopy !== "function" || typeof fl.openDocument !== "function" || !__copyDir) {
            throw new Error("Animate cannot create a disposable copy for tween export.");
        }
        var copyBase = __copyDir + (__copyDir.indexOf("\\") >= 0 ? "\\" : "/") + "lottie-export-" + new Date().getTime();
        state.copyURI = FLfile.platformPathToURI(copyBase + ".fla");
        var copyIndex = 1;
        while (FLfile.exists(state.copyURI)) {
            state.copyURI = FLfile.platformPathToURI(copyBase + "-" + copyIndex + ".fla");
            copyIndex++;
        }
        state.copyPlatformPath = FLfile.uriToPlatformPath(state.copyURI);
        try {
            state.doc.saveAsCopy(state.copyURI);
            if (!FLfile.exists(state.copyURI)) throw new Error("Animate did not create the disposable Lottie copy.");
            fl.openDocument(state.copyURI);
            var openedCopy = fl.getDocumentDOM();
            if (!openedCopy || FLfile.uriToPlatformPath(openedCopy.pathURI) !== state.copyPlatformPath) {
                throw new Error("Animate did not open the disposable Lottie copy.");
            }
            state.copyDoc = openedCopy;
            state.doc = state.copyDoc;
            state.targetPathURI = state.copyDoc.pathURI;
            state.timeline = state.doc.getTimeline();
            state.oldFrame = state.timeline.currentFrame;
            bakeTweens(state);
            sampleMotionTweens(state);
        } catch (copyError) {
            try {
                cleanupCopy(state);
            } catch (cleanupError) {
                // Preserve the failure that prevented copy setup.
            }
            throw copyError;
        }
    } else {
        // Without a copy (a Motion-only document), sample the original; extraction already enters
        // Library timelines in place for such documents (docs/animate-quirks.md).
        sampleMotionTweens(state);
    }
    state.output = [
        // Field order is defined by server/src/tools/lottie/protocol.ts.
        "META|" +
            encodeURIComponent(state.platformPath) +
            "|" +
            encodeURIComponent(state.originalName || "Untitled") +
            "|" +
            state.doc.frameRate +
            "|" +
            state.doc.width +
            "|" +
            state.doc.height +
            "|" +
            state.frameCount +
            "|" +
            state.firstFrame +
            "|" +
            state.lastFrame
    ];
    state.metaRowCount = state.output.length;
    try {
        // Nested MovieClips below Graphic-only ancestors become stage rows: decide which items qualify,
        // then collect their visible runs before the stage pass writes the rows.
        decideHoistedClips(state);
        collectHoistRuns(state, state.firstFrame, state.lastFrame);
        // Stage rows first; the A sections follow once the stage pass finished.
        state.scopeBounds[scopeMapKey("")] = { from: state.firstFrame, to: state.lastFrame };
        extractScope(state, "", state.timeline, state.firstFrame, state.lastFrame, true, state.metaRowCount);
        for (var usedIndex = 0; usedIndex < state.usedOrder.length; usedIndex++) {
            var symbolEntry = state.usedOrder[usedIndex];
            var headerIndex = state.output.length;
            // The copy's library item is the baked one; the planning entry may still name the original.
            var currentItem = libraryItemByName(state, symbolEntry.name) || symbolEntry.item;
            refreshItem(state, currentItem);
            var symbolTimeline = currentItem.timeline;
            // Field order is defined by server/src/tools/lottie/protocol.ts.
            var viewportOffset = symbolViewportOffset(state, currentItem);
            state.output.push("A|" + wireName(symbolEntry.name) + "|" + wireName(symbolEntry.name) + "|" +
                symbolEntry.frames + "|" + viewportOffset.x + "|" + viewportOffset.y);
            state.scopeBounds[scopeMapKey(symbolEntry.name)] = { from: 0, to: symbolEntry.frames - 1 };
            extractScope(state, symbolEntry.name, symbolTimeline, 0, symbolEntry.frames - 1, false, headerIndex + 1);
        }
        // The JSFL runner JSON-parses every result, so the line protocol travels as one JSON string.
        return serialize(state.output.join("\n"));
    } finally {
        state.timeline.currentFrame = state.oldFrame;
        cleanupCopy(state);
    }
})()
