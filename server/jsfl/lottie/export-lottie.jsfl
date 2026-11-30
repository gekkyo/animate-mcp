// @requires shared/export-common, lottie/contours, lottie/tween-group, lottie/movie-script, lottie/symbol, lottie/scope, lottie/diagnostics, lottie/motion, lottie/motion-scan, lottie/rows, lottie/hoist, lottie/extraction, lottie/tween-bake
(function () {
    // Export-wide state; every lottie/* helper takes it as its first parameter.
    var state = {
        doc: null, timeline: null, originalDoc: null, originalTimeline: null, isCanvas: false,
        originalPathURI: "", originalName: "", originalFrame: 0, originalModified: null,
        originalScene: -1, originalContext: "",
        targetPathURI: "", platformPath: "", oldFrame: 0, frameCount: 0, firstFrame: 0, lastFrame: 0,
        originalFrameMoved: false,
        hasTween: false, sourceDocClass: "", sourceAs3Path: "",
        skipCopyForSourceLinks: false, sourceLinks: false, needsCopy: false, motionCopyRequired: false,
        metaRow: "", motionOmittedCount: 0,
        copyURI: null, copyPlatformPath: null, copyDoc: null, activeDocMatches: null,
        copySaveAttempted: false, copyLeak: "", copyDocsBefore: null, copyNote: "",
        // Wire rows: the META row, then every scope's rows appended by extraction.
        output: [], metaRowCount: 0,
        // Tween conversion outcomes and Motion sampling results.
        tweenMovieScriptPlans: {}, tweenItems: {}, bakeResults: {},
        motionMatrices: {}, motionAlphas: {}, classicAlphas: {},
        // Converted spans of stage mask layers, by layer index; the mask plan reads only these.
        // The instance shapes are the symbol-local contours a Graphic-instance mask places per frame.
        maskShapeSpans: {}, maskClassicSpans: {}, maskSymbolShapes: {},
        motionAlphaCurves: {}, motionAlphaCurveFrames: {},
        motionTransformData: {}, motionTransformFrames: {}, motionTransformEmitted: {}, motionCurveFrameKeys: {},
        motionSpanEnds: {}, motionSpanStarts: {}, motionSpanDisabled: {},
        // Extraction-time opacity rows and curve usage, per scope.
        scopeOpacityRows: {}, scopeCurves: {}, scopeCurveSlots: {}, scopeCurveDisabled: {},
        scopeEase: {}, scopeGroups: {}, scopeKeyframes: {},
        groupStarts: {}, groupSuppress: {}, groupSlots: {}, scopeSlots: {}, groupState: null,
        // Symbol definitions the wire may reference, and the ones it does reference.
        plannedSymbols: {}, plannedOrder: [], plannedTween: false, tweenScanned: {},
        // Reachable Library items that read a Motion span, including flattened definitions.
        motionItems: [], motionScanned: {},
        // Motion frames the hoist walk skipped in this pass; its origin is then uncertain for the
        // exported range, with a confirmed failure reason when the copy pass could read one.
        hoistMotionOmitted: false, hoistMotionFailure: "",
        nestedDisabled: {}, symbolBoundsCache: {}, instancePlacements: {}, compactContent: {},
        // Per-pass name -> Library item map; reset before every extraction pass.
        libraryItems: {},
        usedSymbols: {}, usedOrder: [],
        // Rows and origin walks already written in the current scope attempt.
        emittedInstances: {}, instanceOrigins: {}, instanceProbes: {}, instanceRuns: {},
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
    state.originalScene = sceneIndexOf(state.originalDoc);
    state.originalContext = editContextKey(state.originalTimeline);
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
    state.skipCopyForSourceLinks = Boolean(state.originalPathURI &&
        (state.sourceDocClass || state.sourceAs3Path));
    // Independent of tween detection: a source-linked document never takes the disposable copy.
    state.sourceLinks = state.skipCopyForSourceLinks;
    // Field order is defined by server/src/tools/lottie/protocol.ts. The first extraction pass
    // always starts from this row; a copy pass discards everything after it and re-extracts.
    state.metaRow = "META|" +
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
        state.lastFrame;
    state.output = [state.metaRow];
    state.metaRowCount = state.output.length;
    if (state.hasTween) {
        // A baked span already needs the copy; keep the existing refusal and copy behavior.
        state.needsCopy = Boolean(state.originalPathURI && !state.skipCopyForSourceLinks);
        state.motionCopyRequired = !state.needsCopy;
    } else {
        // No baked span: extract once on the original without selecting frames or entering items,
        // then copy only when that extraction actually omitted a Motion frame.
        state.needsCopy = false;
        state.motionCopyRequired = true;
    }
    if (state.needsCopy) {
        refuseUnsavedSpan(state, "tween", true);
    }
    /**
     * Samples supported Motion spans on the stage and in every reachable symbol timeline that
     * holds one, including definitions that are flattened instead of exported as a precomp.
     * @param state Shared export state.
     * @param stageFrom First stage frame to sample; hoist origins may walk before the exported range.
     * @returns Nothing.
     */
    function sampleMotionTweens(state, stageFrom) {
        var stageState = saveTimelineProbe(state.timeline);
        try {
            if (timelineHasMotionSpan(state.timeline, stageFrom, state.lastFrame)) {
                sampleMotionSpans(state, state.timeline, "", stageFrom, state.lastFrame, state.firstFrame);
            }
            for (var itemIndex = 0; itemIndex < state.motionItems.length; itemIndex++) {
                var motionName = state.motionItems[itemIndex];
                state.doc.library.editItem(motionName);
                try {
                    var innerTimeline = state.doc.getTimeline();
                    if (!timelineHasMotionSpan(innerTimeline)) continue;
                    sampleMotionSpans(state, innerTimeline, motionName, 0, innerTimeline.frameCount - 1, 0);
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
     * Names a timeline's edit context: its Library item while editing a symbol, or the scene.
     * @param timeline Timeline to describe.
     * @returns A key that only matches the same scene or the same Library item.
     */
    function editContextKey(timeline) {
        // shared/edit-state.jsfl relies on the same distinction: a scene timeline has no libraryItem.
        try {
            var item = timeline && timeline.libraryItem;
            return item && item.name ? "item:" + item.name : "scene";
        } catch (contextError) {
            // An unreadable context cannot be compared, so the copy path treats it as a mismatch.
            return "unconfirmed";
        }
    }
    /**
     * Reads a document's active scene index. Extraction reads only the active timeline, so the
     * disposable copy must show the same scene as the original.
     * @param doc Document whose active scene to read.
     * @returns The active scene index, or -1 when Animate does not report one.
     */
    function sceneIndexOf(doc) {
        try {
            var index = doc.currentTimeline;
            return typeof index === "number" && index >= 0 ? index : -1;
        } catch (sceneError) {
            return -1;
        }
    }
    /**
     * Classifies one listed document against the disposable copy.
     * @param openDoc Listed or active document.
     * @param copyDoc Disposable copy document, or null when adoption has not identified one yet.
     * @param platformPath Copy platform path.
     * @param copyName The copy's name, captured before closing it.
     * @returns "copy" when it is the copy, "other" when it is provably another document, "unknown" otherwise.
     */
    function listedCopyState(openDoc, copyDoc, platformPath, copyName) {
        if (!openDoc) return "unknown";
        if (copyDoc && openDoc === copyDoc) return "copy";
        var docPath;
        try {
            docPath = openDoc.pathURI;
        } catch (pathError) {
            return "unknown";
        }
        if (typeof docPath === "string" && docPath) {
            return FLfile.uriToPlatformPath(docPath) === platformPath ? "copy" : "other";
        }
        if (docPath !== undefined && docPath !== "") return "unknown";
        // An unsaved document has no path; only a readable, different name proves it is not the
        // copy. A missing name or an unknown copy name leaves the entry unidentified.
        var docName;
        try {
            docName = openDoc.name;
        } catch (nameError) {
            return "unknown";
        }
        if (typeof docName !== "string" || !docName || !copyName) return "unknown";
        return docName === copyName ? "unknown" : "other";
    }
    /**
     * Closes the owned disposable copy only. A candidate path alone never identifies a document
     * as ours, and a document on any other path is never closed.
     * @param state Shared export state.
     * @returns Nothing.
     */
    function closeCopyDocument(state) {
        var copyDoc = state.copyDoc;
        if (!copyDoc) return;
        if (!state.copyPlatformPath || FLfile.uriToPlatformPath(copyDoc.pathURI) !== state.copyPlatformPath) {
            throw new Error("Refusing to close a document other than the disposable Lottie copy.");
        }
        // Capture the copy's name before closing: Animate can stop reporting it afterwards.
        var copyName = "";
        try {
            copyName = String(copyDoc.name || "");
        } catch (nameError) {
            copyName = "";
        }
        copyDoc.close(false);
        // A close that returns without throwing can still leave the document open. Remove the file
        // only when the copy is provably gone; an unreadable or unidentifiable entry stays unknown,
        // so the path is reported instead of deleting an open document's file.
        var activeDoc = fl.getDocumentDOM();
        if (activeDoc) {
            var activeState = listedCopyState(activeDoc, copyDoc, state.copyPlatformPath, copyName);
            if (activeState === "copy") {
                throw new Error("The disposable Lottie copy is still open; left " + state.copyURI + ".");
            }
            if (activeState === "unknown") {
                throw new Error("Animate cannot confirm the disposable Lottie copy closed; left " + state.copyURI + ".");
            }
        }
        var openDocumentsNow = fl.documents;
        if (!openDocumentsNow || typeof openDocumentsNow.length !== "number") {
            throw new Error("Animate cannot confirm the disposable Lottie copy closed; left " + state.copyURI + ".");
        }
        for (var index = 0; index < openDocumentsNow.length; index++) {
            var listedState = listedCopyState(openDocumentsNow[index], copyDoc, state.copyPlatformPath, copyName);
            if (listedState === "copy") {
                throw new Error("The disposable Lottie copy is still open; left " + state.copyURI + ".");
            }
            if (listedState === "unknown") {
                throw new Error("Animate cannot confirm the disposable Lottie copy closed; left " + state.copyURI + ".");
            }
        }
        state.copyDoc = null;
    }
    /**
     * Closes only the confirmed export copy, removes its file once, and verifies the source remains
     * active. An unconfirmed candidate is never explored or deleted; its path is reported instead.
     * @param state Shared export state.
     * @returns Nothing.
     */
    function cleanupCopy(state) {
        if (state.copyDoc) {
            closeCopyDocument(state);
            removeCopyFile(state);
        } else if (state.copySaveAttempted && state.copyURI && !state.copyLeak) {
            // A failed save or open is not explored, adopted, closed or deleted.
            state.copyLeak = "Lottie copy ownership is unconfirmed; left " + state.copyURI + ".";
        }
        if (fl.getDocumentDOM() !== state.originalDoc || state.originalDoc.pathURI !== state.originalPathURI ||
            state.originalTimeline.currentFrame !== state.originalFrame ||
            (state.originalModified !== null && state.originalDoc.isModified() !== state.originalModified)) {
            throw new Error("Lottie export changed the original document state.");
        }
    }
    /**
     * Removes the confirmed copy's file once and reports whether a failed removal left it behind.
     * @param state Shared export state.
     * @returns Nothing.
     */
    function removeCopyFile(state) {
        var existsBefore;
        try {
            existsBefore = FLfile.exists(state.copyURI);
        } catch (existsError) {
            state.copyLeak = "Could not verify the disposable Lottie copy; left " + state.copyURI + ".";
            throw existsError;
        }
        if (existsBefore === false) return;
        if (existsBefore !== true) {
            state.copyLeak = "Could not verify the disposable Lottie copy; left " + state.copyURI + ".";
            throw new Error("Animate cannot report whether the disposable Lottie copy exists.");
        }
        try {
            FLfile.remove(state.copyURI);
        } catch (removeError) {
            // One attempt only: classify what is on disk now and keep the error visible.
            var existsAfter = null, stateUnknown = false;
            try {
                existsAfter = FLfile.exists(state.copyURI);
            } catch (checkError) {
                stateUnknown = true;
            }
            if (!stateUnknown && existsAfter === false) {
                state.copyNote = "copy removal failed: " + errorMessage(removeError) + "; the copy is gone now.";
            } else if (!stateUnknown && existsAfter === true) {
                state.copyLeak = "Could not remove the disposable Lottie copy at " + state.copyURI +
                    " (" + errorMessage(removeError) + ").";
            } else {
                state.copyLeak = "Could not verify the disposable Lottie copy at " + state.copyURI +
                    " (" + errorMessage(removeError) + "); left it in place.";
            }
            throw removeError;
        }
        var existsNow;
        try {
            existsNow = FLfile.exists(state.copyURI);
        } catch (checkError) {
            state.copyLeak = "Could not verify the disposable Lottie copy; left " + state.copyURI + ".";
            throw checkError;
        }
        if (existsNow === true) {
            state.copyLeak = "Could not remove the disposable Lottie copy at " + state.copyURI + ".";
            throw new Error("Could not delete the disposable Lottie copy.");
        }
        if (existsNow !== false) {
            state.copyLeak = "Could not verify the disposable Lottie copy; left " + state.copyURI + ".";
            throw new Error("Animate cannot report whether the disposable Lottie copy exists.");
        }
    }
    /**
     * Tells whether any open document already uses a candidate path.
     * @param state Shared export state.
     * @param pathURI Candidate copy URI.
     * @returns True when an open document has that platform path.
     */
    function candidatePathOpen(state, pathURI) {
        var documents = fl.documents;
        if (!documents || typeof documents.length !== "number") {
            throw new Error("Animate cannot verify open documents for the disposable Lottie copy.");
        }
        var platformPath = FLfile.uriToPlatformPath(pathURI);
        for (var index = 0; index < documents.length; index++) {
            var candidate = documents[index];
            if (candidate && candidate.pathURI &&
                FLfile.uriToPlatformPath(candidate.pathURI) === platformPath) {
                return true;
            }
        }
        return false;
    }
    /**
     * Creates and opens the disposable copy, leaving it as the active export document.
     * @param state Shared export state.
     * @returns Nothing.
     */
    function openCopy(state) {
        if (typeof FLfile.exists !== "function" || typeof FLfile.remove !== "function" ||
            typeof FLfile.uriToPlatformPath !== "function" || typeof FLfile.platformPathToURI !== "function" ||
            typeof state.doc.saveAsCopy !== "function" || typeof fl.openDocument !== "function" || !__copyDir) {
            throw new Error("Animate cannot create a disposable copy for tween export.");
        }
        var copyBase = __copyDir + (__copyDir.indexOf("\\") >= 0 ? "\\" : "/") + "lottie-export-" + new Date().getTime();
        state.copyURI = FLfile.platformPathToURI(copyBase + ".fla");
        var copyIndex = 1;
        // A candidate is usable only when its absence is confirmed and no open document owns it.
        // An unreadable existence check (not a boolean) stops the run instead of risking an
        // overwrite: FLfile.exists and saveAsCopy are not atomic, so the timestamped name and the
        // per-candidate re-check are the best available guard against a file created in between.
        while (true) {
            var candidateExists = FLfile.exists(state.copyURI);
            if (candidateExists !== true && candidateExists !== false) {
                throw new Error("Animate cannot verify the disposable Lottie copy path.");
            }
            if (candidateExists === false && !candidatePathOpen(state, state.copyURI)) break;
            state.copyURI = FLfile.platformPathToURI(copyBase + "-" + copyIndex + ".fla");
            copyIndex++;
        }
        state.copyPlatformPath = FLfile.uriToPlatformPath(state.copyURI);
        state.copySaveAttempted = false;
        state.copyLeak = "";
        state.copyDocsBefore = null;
        try {
            state.copySaveAttempted = true;
            if (state.doc.saveAsCopy(state.copyURI) !== true) {
                throw new Error("Animate did not create the disposable Lottie copy.");
            }
            // Ownership starts only when this run can see its copy on disk; an unreadable check
            // leaves the file unowned so cleanup never deletes a file it cannot prove it created.
            var copyCreated = FLfile.exists(state.copyURI);
            if (copyCreated !== true) {
                throw new Error(copyCreated === false
                    ? "Animate did not create the disposable Lottie copy."
                    : "Animate cannot verify the disposable Lottie copy.");
            }
            // Snapshot before open: only a document this call opens may be closed later. A path that
            // is already open belongs to the user (or an earlier copy): leave it alone. An
            // unavailable document list is not an empty one and must stop before open.
            var openDocumentsNow = fl.documents;
            if (!openDocumentsNow || typeof openDocumentsNow.length !== "number") {
                throw new Error("Animate cannot list open documents for the disposable Lottie copy.");
            }
            var openDocumentCount = openDocumentsNow.length;
            state.copyDocsBefore = [];
            for (var existingIndex = 0; existingIndex < openDocumentCount; existingIndex++) {
                var existingDoc = openDocumentsNow[existingIndex];
                if (!existingDoc) continue;
                state.copyDocsBefore.push(existingDoc);
                if (existingDoc.pathURI &&
                    FLfile.uriToPlatformPath(existingDoc.pathURI) === state.copyPlatformPath) {
                    throw new Error("The disposable Lottie copy path is already open; refusing to use it.");
                }
            }
            fl.openDocument(state.copyURI);
            var openedCopy = fl.getDocumentDOM();
            if (!openedCopy || FLfile.uriToPlatformPath(openedCopy.pathURI) !== state.copyPlatformPath) {
                throw new Error("Animate did not open the disposable Lottie copy.");
            }
            // A document from the pre-open snapshot is not the copy this call opened.
            if (state.copyDocsBefore.indexOf(openedCopy) >= 0) {
                throw new Error("Animate returned a document that was already open as the disposable Lottie copy.");
            }
            state.copyDoc = openedCopy;
            state.doc = state.copyDoc;
            state.targetPathURI = state.copyDoc.pathURI;
            state.timeline = state.doc.getTimeline();
            state.oldFrame = state.timeline.currentFrame;
            // unverified: whether saveAsCopy can reopen the copy on another scene, and whether every
            // build reports doc.currentTimeline. Extraction reads only the active timeline, so an
            // unconfirmed scene refuses rather than exporting another scene's content.
            var copyScene = sceneIndexOf(state.doc);
            if (state.originalScene < 0 || copyScene < 0) {
                throw new Error("Animate cannot confirm the disposable Lottie copy shows the original scene; refusing to export.");
            }
            if (copyScene !== state.originalScene) {
                throw new Error("The disposable Lottie copy opened on another scene; refusing to export.");
            }
            // unverified: whether openDocument always opens the copy in a scene. A run started
            // inside a Library item cannot be replayed there, and exporting the scene instead
            // would silently change the output.
            var copyContext = editContextKey(state.timeline);
            if (state.originalContext === "unconfirmed" || copyContext === "unconfirmed" ||
                copyContext !== state.originalContext) {
                throw new Error("The disposable Lottie copy opened outside the original edit context; refusing to export.");
            }
        } catch (copyError) {
            // Never explore, adopt, close or remove after a failed save or open: a document this
            // run did not confirm stays untouched, and cleanupCopy reports the candidate path.
            throw copyError;
        }
    }
    /**
     * Refuses a saved document whose unsaved edits a span would ignore. A source-linked document
     * can never take the copy, so its message names the partial result that saving still leaves.
     * @param state Shared export state.
     * @param kind Span kind named in the message ("tween" or "Motion").
     * @param requireDirtyState Whether a missing dirty-state API must refuse too; the baked-tween
     *   path cannot tell whether its copy is safe, while a Motion span only loses its copy and
     *   keeps the per-frame diagnostic.
     * @returns Nothing.
     */
    function refuseUnsavedSpan(state, kind, requireDirtyState) {
        if (!state.originalPathURI) return;
        if (typeof state.originalDoc.isModified !== "function") {
            if (!requireDirtyState) return;
            throw new Error("Animate cannot report unsaved edits; cannot export a tween span safely.");
        }
        state.originalModified = state.originalDoc.isModified();
        if (state.originalModified !== true) return;
        var message = "The document has a " + kind + " span and unsaved edits; " +
            "save and run again before exporting Lottie.";
        if (state.sourceLinks) {
            message += " A source-linked document still exports without that span and reports it as a diagnostic.";
        }
        throw new Error(message);
    }
    /**
     * Tells whether the first extraction pass may be replayed on a disposable copy.
     * @param state Shared export state.
     * @returns True when the copy is possible and the document has no unsaved edits.
     */
    function canCopyForMotion(state) {
        if (!state.originalPathURI || state.sourceLinks) return false;
        if (typeof state.originalDoc.isModified !== "function") return false;
        state.originalModified = state.originalDoc.isModified();
        return state.originalModified !== true;
    }
    /**
     * Runs the stage and symbol extraction passes, appending rows after the META row.
     * @param state Shared export state.
     * @returns Nothing.
     */
    function runExtraction(state) {
        // Extraction moves the active timeline's playhead. Remember when that is the original so
        // only that case needs a restore (and only while the original is active).
        if (state.timeline === state.originalTimeline) state.originalFrameMoved = true;
        // Nested MovieClips below Graphic-only ancestors become stage rows: decide which items qualify,
        // then collect their visible runs before the stage pass writes the rows.
        decideHoistedClips(state);
        collectHoistRuns(state, state.firstFrame, state.lastFrame);
        // Stage rows first; the A sections follow once the stage pass finished.
        state.scopeBounds[scopeMapKey("")] = { from: state.firstFrame, to: state.lastFrame };
        extractScope(state, "", state.timeline, state.firstFrame, state.lastFrame, state.metaRowCount);
        // A Motion frame the hoist walk could not read leaves the playhead origin uncertain for
        // the whole exported range. One range-level row: it names no clip, and keeps a confirmed
        // failure reason (for example motion-read-failed) when the copy pass could read one.
        if (state.hoistMotionOmitted) {
            state.output.splice(state.metaRowCount, 0,
                "D|" + state.firstFrame + "||tween|" + (state.hoistMotionFailure || "phase-uncertain") +
                ";range=" + (state.firstFrame + 1) + "-" + (state.lastFrame + 1));
        }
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
            extractScope(state, symbolEntry.name, symbolTimeline, 0, symbolEntry.frames - 1, headerIndex + 1);
        }
    }
    /**
     * Drops the first pass's rows and placement caches before re-extracting on the copy. Planning
     * data (definitions, Motion item names) describes the identical document and stays.
     * @param state Shared export state.
     * @returns Nothing.
     */
    function resetExtractionState(state) {
        state.output = [state.metaRow];
        state.usedSymbols = {};
        state.usedOrder = [];
        state.instancePlacements = {};
        state.compactContent = {};
        state.emittedInstances = {};
        state.instanceOrigins = {};
        state.instanceProbes = {};
        state.instanceRuns = {};
        state.libraryItems = {};
        state.scopeOpacityRows = {};
        state.scopeCurves = {};
        state.scopeCurveSlots = {};
        state.scopeCurveDisabled = {};
        state.scopeEase = {};
        state.scopeGroups = {};
        state.scopeKeyframes = {};
        state.groupStarts = {};
        state.groupSuppress = {};
        state.groupSlots = {};
        state.scopeSlots = {};
        state.hoistPlan = {};
        state.hoistRuns = [];
        state.hoistLayerRuns = {};
        state.hoistRecordCache = {};
        state.clipReach = {};
        state.nestedDisabled = {};
        state.symbolBoundsCache = {};
        state.scopeBounds = {};
        state.scopeTimelines = {};
        state.tweenMovieScriptPlans = {};
        state.movieScriptPlans = {};
        state.bakeResults = {};
        state.classicAlphas = {};
        state.maskShapeSpans = {};
        state.maskClassicSpans = {};
        state.maskSymbolShapes = {};
        state.motionMatrices = {};
        state.motionAlphas = {};
        state.motionAlphaCurves = {};
        state.motionAlphaCurveFrames = {};
        state.motionTransformData = {};
        state.motionTransformFrames = {};
        state.motionTransformEmitted = {};
        state.motionCurveFrameKeys = {};
        state.motionSpanEnds = {};
        state.motionSpanStarts = {};
        state.motionSpanDisabled = {};
        state.enteredSymbolItems = {};
        state.motionOmittedCount = 0;
        state.hoistMotionOmitted = false;
        state.hoistMotionFailure = "";
        state.groupState = { groupSpans: [], groupStarts: state.groupStarts, groupSuppress: state.groupSuppress,
            groupSlots: state.groupSlots, bakeResults: state.bakeResults,
            firstFrame: state.firstFrame, lastFrame: state.lastFrame };
    }
    var resultText = null, failure = null, failureRaised = false;
    try {
        if (state.hasTween) {
            if (state.needsCopy) {
                openCopy(state);
                bakeTweens(state);
                // A hoist appearance origin may walk before the exported range, so sample from 0.
                sampleMotionTweens(state, 0);
            }
            runExtraction(state);
        } else {
            runExtraction(state);
            if (state.motionOmittedCount > 0 && canCopyForMotion(state)) {
                resetExtractionState(state);
                // Restore while the original is still active; the copy is never written to after.
                if (state.originalFrameMoved) {
                    if (fl.getDocumentDOM() !== state.originalDoc) {
                        throw new Error("Lottie export cannot restore the original frame: another document is active.");
                    }
                    state.originalTimeline.currentFrame = state.originalFrame;
                    state.originalFrameMoved = false;
                }
                openCopy(state);
                state.needsCopy = true;
                state.motionCopyRequired = false;
                // Hoist origins may lie before the exported range, so sample the stage from frame 0.
                sampleMotionTweens(state, 0);
                runExtraction(state);
            }
        }
        // Motion frames stay on the partial path only when the copy was refused, and that path can
        // come from either branch (a refused Classic copy used to bypass the Motion refusal).
        if (state.motionOmittedCount > 0) refuseUnsavedSpan(state, "Motion", false);
        // The JSFL runner JSON-parses every result, so the line protocol travels as one JSON string.
        resultText = serialize(state.output.join("\n"));
    } catch (exportError) {
        failure = exportError;
        failureRaised = true;
    }
    var restoreError = null, restoreRaised = false;
    /**
     * Reads a caught failure's message. An exception without a usable message still counts as a
     * failure, so null/false/empty throws keep their presence instead of returning a null result.
     * @param caught Thrown value.
     * @returns The message text.
     */
    function errorMessage(caught) {
        if (caught && caught.message) return String(caught.message);
        return typeof caught === "string" && caught ? caught : "Lottie export failed.";
    }
    // Only the case whose extraction ran on the original needs a restore, and only while that
    // document is active. A copy-path export never writes the inactive original's playhead; if
    // another document became active, leave the original untouched and fail after cleanup.
    if (state.originalFrameMoved && state.timeline === state.originalTimeline) {
        if (fl.getDocumentDOM() !== state.originalDoc) {
            restoreError = new Error("Lottie export cannot restore the original frame: another document is active.");
            restoreRaised = true;
        } else {
            try {
                state.originalTimeline.currentFrame = state.originalFrame;
                state.originalFrameMoved = false;
            } catch (frameError) {
                // Keep the original's safety first: the copy is still closed and removed below even
                // when restoring the frame fails, and the failure is reported after cleanup.
                restoreError = frameError;
                restoreRaised = true;
            }
        }
    }
    var cleanupError = null, cleanupRaised = false;
    try {
        cleanupCopy(state);
    } catch (caughtCleanup) {
        cleanupError = caughtCleanup;
        cleanupRaised = true;
    }
    // Keep the original failure first, then carry every cleanup/restore detail and any copy path
    // that may still be on disk: one failure must not hide another.
    var details = [];
    if (restoreRaised && (!failureRaised || errorMessage(failure).indexOf(errorMessage(restoreError)) < 0)) {
        details.push("frame restore failed: " + errorMessage(restoreError));
    }
    if (cleanupRaised) {
        details.push("copy cleanup failed: " + errorMessage(cleanupError));
        // A close that threw leaves the tracked document open, so its path may still exist.
        if (state.copyDoc && state.copyURI) details.push("copy may remain: " + state.copyURI);
    }
    if (state.copyNote) {
        details.push(state.copyNote);
        state.copyNote = "";
    }
    if (state.copyLeak) {
        details.push(state.copyLeak);
        state.copyLeak = "";
    }
    if (failureRaised) {
        if (details.length) throw new Error(errorMessage(failure) + " (" + details.join("; ") + ")");
        if (failure) throw failure;
        throw new Error(errorMessage(failure));
    }
    if (details.length) throw new Error(details.join("; "));
    return resultText;
})()
