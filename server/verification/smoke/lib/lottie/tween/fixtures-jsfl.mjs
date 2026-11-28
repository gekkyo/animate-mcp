// The JSFL that authors a tween fixture from its spec (not in CI).
import { TWEEN_FRAME_COUNT } from "./fixtures-shared.mjs";

/**
 * Returns a spec's authored keyframes with a closing keyframe at the last exported frame.
 * Every fixture layer must expose all exported frames; a shorter layer leaves `frames[last]`
 * undefined (seen live 2026-11-20) and would not hold its pose through the range. The inserted
 * keyframe copies the previous pose, the same copy the legacy single-span path reads back.
 * @param spec Layer spec, with optional `keys` and `spans`.
 * @returns Keys in frame order, ending at the last exported frame for a span spec.
 */
export function tweenKeysForExport(spec) {
    const keys = spec.keys ?? [];
    if (!spec.spans || keys.at(-1)?.frame === TWEEN_FRAME_COUNT - 1) {
        return keys;
    }
    return [...keys, { frame: TWEEN_FRAME_COUNT - 1 }];
}

/**
 * Builds the Motion mirror/hoist fixture document JSFL: a constant -1 flip, a 1 -> -1 crossing that
 * samples no exact zero, and a MovieClip hoisted below a Graphic whose placement carries a Motion span.
 * @param pathURI Exact disposable document URI.
 * @param stage Stage dimensions and frame rate.
 * @returns JSFL source that creates the fixture and returns its readback rows.
 */
function buildMotionEdgesFixtureCode(pathURI, stage) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active Motion edge smoke document");
        /**
         * Tells whether the library already holds an item.
         * @param name Library item name.
         * @returns True when the item exists.
         */
        function hasLibraryItem(name) {
            var items = doc.library.items || [];
            for (var scanIndex = 0; scanIndex < items.length; scanIndex++) {
                if (items[scanIndex] && String(items[scanIndex].name) === String(name)) return true;
            }
            return false;
        }
        doc.backgroundColor = "#FFFFFF"; doc.width = ${stage.width}; doc.height = ${stage.height}; doc.frameRate = ${stage.frameRate};
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null, rows = [];
        fill.style = "solid"; fill.color = "#000000"; stroke.style = "noStroke";
        try {
            doc.setCustomFill(fill); doc.setCustomStroke(stroke);
            /**
             * Creates a Library item when it is missing.
             * @param type Item type.
             * @param name Item name.
             * @returns Nothing.
             */
            function newItem(type, name) {
                if (!hasLibraryItem(name) && !doc.library.addNewItem(type, name)) throw new Error("Could not create " + name);
            }
            /**
             * Draws one filled, unstroked rectangle on the active timeline.
             * @param left Left edge.
             * @param top Top edge.
             * @param right Right edge.
             * @param bottom Bottom edge.
             * @returns Nothing.
             */
            function drawRect(left, top, right, bottom) {
                doc.addNewRectangle({left: left, top: top, right: right, bottom: bottom}, 0, false, true);
            }
            /**
             * Replaces one Motion property's keyframes with a linear two-key segment.
             * @param source Motion object XML.
             * @param id Property id.
             * @param startAnchor Start anchor.
             * @param endAnchor End anchor.
             * @param spanStart First span frame.
             * @param spanEnd Last span frame.
             * @returns Updated XML.
             */
            function putChannel(source, id, startAnchor, endAnchor, spanStart, spanEnd) {
                var expression = new RegExp('(<Property[^>]*id="' + id + '"[^>]*>)([\\\\s\\\\S]*?)(</Property>)');
                var match = expression.exec(source);
                if (!match) throw new Error("Motion property missing: " + id);
                var timeScale = Number((source.match(/TimeScale="([0-9]+)"/) || [])[1] || 24000);
                var dt = (spanEnd - spanStart) * (timeScale / (doc.frameRate || 24)), delta = endAnchor - startAnchor;
                var kf0 = '<Keyframe anchor="0,' + startAnchor + '" next="' + dt * 0.25 + "," + (startAnchor + delta * 0.25) + '" previous="0,' + startAnchor + '" roving="0" timevalue="0"/>';
                var kf1 = '<Keyframe anchor="0,' + endAnchor + '" next="0,' + endAnchor + '" previous="' + -dt * 0.25 + "," + (startAnchor + delta * 0.75) + '" roving="0" timevalue="' + dt + '"/>';
                return source.slice(0, match.index) + match[1] + kf0 + kf1 + match[3] + source.slice(match.index + match[0].length);
            }
            /**
             * Writes channels into one Motion span; the span frame must be selected to read its XML.
             * @param targetTimeline Timeline holding the span.
             * @param layerIndex Zero-based layer.
             * @param channels Map of Motion property id to [startAnchor, endAnchor].
             * @param spanStart First span frame.
             * @param spanEnd Last span frame.
             * @returns Nothing.
             */
            function authorMotion(targetTimeline, layerIndex, channels, spanStart, spanEnd) {
                targetTimeline.currentLayer = layerIndex;
                targetTimeline.currentFrame = spanStart;
                targetTimeline.setSelectedFrames(spanStart, spanStart + 1);
                var spanFrame = targetTimeline.layers[layerIndex].frames[spanStart];
                if (!spanFrame || spanFrame.tweenType !== "motion object") throw new Error("Layer " + layerIndex + " has no Motion span at frame " + spanStart);
                var xml = String(spanFrame.getMotionObjectXML());
                for (var id in channels) xml = putChannel(xml, id, channels[id][0], channels[id][1], spanStart, spanEnd);
                targetTimeline.setSelectedFrames(spanStart, spanStart + 1);
                spanFrame.setMotionObjectXML(xml);
            }

            // The pair is wide so the crossing's thinnest frames keep enough ink for the scale check.
            newItem("graphic", "motion_bar"); doc.library.editItem("motion_bar"); drawRect(0, 0, 80, 16); doc.exitEditMode();
            newItem("graphic", "motion_block"); doc.library.editItem("motion_block"); drawRect(0, 0, 40, 40); doc.exitEditMode();
            newItem("graphic", "motion_pair");
            doc.library.editItem("motion_pair");
            var pairTimeline = doc.getTimeline();
            doc.library.addItemToDocument({x: 40, y: 8}, "motion_bar");
            pairTimeline.addNewLayer("Block", "normal", true);
            pairTimeline.currentLayer = 1;
            pairTimeline.currentFrame = 0;
            doc.library.addItemToDocument({x: 100, y: 20}, "motion_block");
            doc.exitEditMode();

            // Three identical inner frames: Animate's authoring preview holds a nested clip's inner frame.
            newItem("movie clip", "motion_clip");
            doc.library.editItem("motion_clip");
            var clipTimeline = doc.getTimeline();
            drawRect(0, 0, 20, 20);
            clipTimeline.insertBlankKeyframe(1); clipTimeline.currentFrame = 1; drawRect(0, 0, 20, 20);
            clipTimeline.insertBlankKeyframe(2); clipTimeline.currentFrame = 2; drawRect(0, 0, 20, 20);
            clipTimeline.currentFrame = 0;
            doc.exitEditMode();

            // Host Graphic: the clip's placement carries the Motion span that the export hoists.
            newItem("graphic", "motion_host");
            doc.library.editItem("motion_host");
            var hostTimeline = doc.getTimeline();
            hostTimeline.currentLayer = 0;
            hostTimeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 25, y: 15}, "motion_clip")) throw new Error("Could not place the Motion clip");
            hostTimeline.layers[0].name = "HoistInner";
            var hostStart = hostTimeline.layers[0].frames[0].elements[0];
            hostTimeline.insertKeyframe(10);
            hostTimeline.createMotionObject(0, 11);
            hostTimeline.currentFrame = 10;
            hostTimeline.layers[0].frames[10].elements[0].x = Number(hostStart.x) + 150;
            authorMotion(hostTimeline, 0, {Motion_X: [0, 150]}, 0, 10);
            var hostSpan = hostTimeline.layers[0].frames[0], hostMiddle = hostTimeline.layers[0].frames[5];
            if (hostSpan.tweenType !== "motion object" || Number(hostSpan.duration) !== 10 ||
                hostMiddle.tweenType !== "motion object" || Number(hostMiddle.startFrame) !== 0 ||
                hostMiddle.elements[0].libraryItem.name !== "motion_clip") {
                throw new Error("Hoist Motion span readback differs");
            }
            var hoistRow = ["tween", "smoke_motion_hoist", hostSpan.tweenType, hostSpan.duration, hostMiddle.tweenType,
                hostMiddle.startFrame, "", "", hostTimeline.layers[0].frames[10].tweenType, hostSpan.motionTweenRotate,
                hostSpan.motionTweenRotateTimes, ""].join("\\t");
            doc.exitEditMode();
            timeline = doc.getTimeline();

            // Constant -1 flip: the whole span is mirrored and follows Motion_X.
            timeline.layers[0].name = "smoke_motion_flip";
            timeline.currentLayer = 0;
            timeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 60, y: 40}, "motion_pair")) throw new Error("Could not place the flip target");
            var flipStart = timeline.layers[0].frames[0].elements[0];
            flipStart.scaleX = -1;
            timeline.insertKeyframe(10);
            timeline.createMotionObject(0, 11);
            timeline.currentFrame = 10;
            timeline.layers[0].frames[10].elements[0].scaleX = -1;
            timeline.layers[0].frames[10].elements[0].x = Number(flipStart.x) + 100;
            authorMotion(timeline, 0, {Motion_X: [0, 100], Scale_X: [-100, -100]}, 0, 10);
            var flipSpan = timeline.layers[0].frames[0], flipMiddle = timeline.layers[0].frames[5];
            if (flipSpan.tweenType !== "motion object" || Number(flipSpan.duration) !== 10) throw new Error("Flip Motion span readback differs");
            rows.push(["tween", "smoke_motion_flip", flipSpan.tweenType, flipSpan.duration, flipMiddle.tweenType,
                flipMiddle.startFrame, flipMiddle.elements[0].rotation, flipMiddle.elements[0].scaleX,
                timeline.layers[0].frames[10].tweenType, flipSpan.motionTweenRotate, flipSpan.motionTweenRotateTimes, ""].join("\\t"));

            // 1 -> -1 crossing over frames 1..10: the zero falls between the frame 5 and 6 samples.
            timeline.addNewLayer("smoke_motion_cross", "normal", true);
            var crossLayer = timeline.currentLayer;
            timeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 60, y: 110}, "motion_pair")) throw new Error("Could not place the crossing target");
            var crossStart = timeline.layers[crossLayer].frames[0].elements[0];
            timeline.insertKeyframe(1);
            timeline.insertKeyframe(10);
            timeline.createMotionObject(1, 11);
            timeline.currentFrame = 10;
            timeline.layers[crossLayer].frames[10].elements[0].scaleX = -1;
            timeline.layers[crossLayer].frames[10].elements[0].x = Number(crossStart.x) + 100;
            authorMotion(timeline, crossLayer, {Motion_X: [0, 100], Scale_X: [100, -100]}, 1, 10);
            var crossSpan = timeline.layers[crossLayer].frames[1], crossMiddle = timeline.layers[crossLayer].frames[5];
            if (crossSpan.tweenType !== "motion object" || Number(crossSpan.duration) !== 9 ||
                crossMiddle.tweenType !== "motion object" || Number(crossMiddle.startFrame) !== 1) {
                throw new Error("Crossing Motion span readback differs");
            }
            rows.push(["tween", "smoke_motion_cross", crossSpan.tweenType, crossSpan.duration, crossMiddle.tweenType,
                crossMiddle.startFrame, crossMiddle.elements[0].rotation, crossMiddle.elements[0].scaleX,
                timeline.layers[crossLayer].frames[10].tweenType, crossSpan.motionTweenRotate, crossSpan.motionTweenRotateTimes, ""].join("\\t"));

            // The Host Graphic is static on stage; its inner Motion span drives the hoisted clip row.
            timeline.addNewLayer("smoke_motion_hoist", "normal", true);
            timeline.currentFrame = 0;
            // The Host is placed by its animated bounds, so x 120 keeps the clip on-canvas at frame 0.
            if (!doc.library.addItemToDocument({x: 120, y: 200}, "motion_host")) throw new Error("Could not place the hoist target");
            timeline.insertFrames(10, false, 0);
            rows.push(hoistRow);

            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
        } catch (error) { operationError = String(error); }
        finally {
            try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); }
            catch (error) { restoreError = String(error); }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        fl.setActiveWindow(doc);
        return rows.join("\\n");
    })()`;
}

/**
 * Builds the Motion bounds fixture document JSFL: a Graphic whose inner Motion moves its nested box
 * from local x = 40 to -30. The stage holds it statically and plays its eleven local frames, so the
 * authoring preview and the export must both show the frames left of the symbol origin.
 * @param pathURI Exact disposable document URI.
 * @param stage Stage dimensions and frame rate.
 * @returns JSFL source that creates the fixture and returns its readback rows.
 */
function buildMotionBoundsFixtureCode(pathURI, stage) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active Motion bounds smoke document");
        /**
         * Tells whether the library already holds an item.
         * @param name Library item name.
         * @returns True when the item exists.
         */
        function hasLibraryItem(name) {
            var items = doc.library.items || [];
            for (var scanIndex = 0; scanIndex < items.length; scanIndex++) {
                if (items[scanIndex] && String(items[scanIndex].name) === String(name)) return true;
            }
            return false;
        }
        doc.backgroundColor = "#FFFFFF"; doc.width = ${stage.width}; doc.height = ${stage.height}; doc.frameRate = ${stage.frameRate};
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null, rows = [];
        fill.style = "solid"; fill.color = "#000000"; stroke.style = "noStroke";
        try {
            doc.setCustomFill(fill); doc.setCustomStroke(stroke);
            /**
             * Creates a Library item when it is missing.
             * @param type Item type.
             * @param name Item name.
             * @returns Nothing.
             */
            function newItem(type, name) {
                if (!hasLibraryItem(name) && !doc.library.addNewItem(type, name)) throw new Error("Could not create " + name);
            }
            /**
             * Draws one filled, unstroked rectangle on the active timeline.
             * @param left Left edge.
             * @param top Top edge.
             * @param right Right edge.
             * @param bottom Bottom edge.
             * @returns Nothing.
             */
            function drawRect(left, top, right, bottom) {
                doc.addNewRectangle({left: left, top: top, right: right, bottom: bottom}, 0, false, true);
            }
            /**
             * Replaces one Motion property's keyframes with a linear two-key segment.
             * @param source Motion object XML.
             * @param id Property id.
             * @param startAnchor Start anchor.
             * @param endAnchor End anchor.
             * @param spanStart First span frame.
             * @param spanEnd Last span frame.
             * @returns Updated XML.
             */
            function putChannel(source, id, startAnchor, endAnchor, spanStart, spanEnd) {
                var expression = new RegExp('(<Property[^>]*id="' + id + '"[^>]*>)([\\\\s\\\\S]*?)(</Property>)');
                var match = expression.exec(source);
                if (!match) throw new Error("Motion property missing: " + id);
                var timeScale = Number((source.match(/TimeScale="([0-9]+)"/) || [])[1] || 24000);
                var dt = (spanEnd - spanStart) * (timeScale / (doc.frameRate || 24)), delta = endAnchor - startAnchor;
                var kf0 = '<Keyframe anchor="0,' + startAnchor + '" next="' + dt * 0.25 + "," + (startAnchor + delta * 0.25) + '" previous="0,' + startAnchor + '" roving="0" timevalue="0"/>';
                var kf1 = '<Keyframe anchor="0,' + endAnchor + '" next="0,' + endAnchor + '" previous="' + -dt * 0.25 + "," + (startAnchor + delta * 0.75) + '" roving="0" timevalue="' + dt + '"/>';
                return source.slice(0, match.index) + match[1] + kf0 + kf1 + match[3] + source.slice(match.index + match[0].length);
            }
            /**
             * Writes channels into one Motion span; the span frame must be selected to read its XML.
             * @param targetTimeline Timeline holding the span.
             * @param layerIndex Zero-based layer.
             * @param channels Map of Motion property id to [startAnchor, endAnchor].
             * @param spanStart First span frame.
             * @param spanEnd Last span frame.
             * @returns Nothing.
             */
            function authorMotion(targetTimeline, layerIndex, channels, spanStart, spanEnd) {
                targetTimeline.currentLayer = layerIndex;
                targetTimeline.currentFrame = spanStart;
                targetTimeline.setSelectedFrames(spanStart, spanStart + 1);
                var spanFrame = targetTimeline.layers[layerIndex].frames[spanStart];
                if (!spanFrame || spanFrame.tweenType !== "motion object") throw new Error("Layer " + layerIndex + " has no Motion span at frame " + spanStart);
                var xml = String(spanFrame.getMotionObjectXML());
                for (var id in channels) xml = putChannel(xml, id, channels[id][0], channels[id][1], spanStart, spanEnd);
                targetTimeline.setSelectedFrames(spanStart, spanStart + 1);
                spanFrame.setMotionObjectXML(xml);
            }

            // The nested box and the host Graphic whose own Motion span moves it left.
            newItem("graphic", "motion_bounds_box"); doc.library.editItem("motion_bounds_box"); drawRect(0, 0, 40, 40); doc.exitEditMode();
            newItem("graphic", "motion_bounds_host");
            doc.library.editItem("motion_bounds_host");
            var hostTimeline = doc.getTimeline();
            hostTimeline.currentLayer = 0;
            hostTimeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 40, y: 10}, "motion_bounds_box")) throw new Error("Could not place the bounds target");
            hostTimeline.layers[0].name = "BoundsInner";
            var boundsStart = hostTimeline.layers[0].frames[0].elements[0];
            hostTimeline.insertKeyframe(10);
            hostTimeline.createMotionObject(0, 11);
            hostTimeline.currentFrame = 10;
            hostTimeline.layers[0].frames[10].elements[0].x = Number(boundsStart.x) - 70;
            authorMotion(hostTimeline, 0, {Motion_X: [0, -70]}, 0, 10);
            var boundsSpan = hostTimeline.layers[0].frames[0], boundsMiddle = hostTimeline.layers[0].frames[5];
            if (boundsSpan.tweenType !== "motion object" || Number(boundsSpan.duration) !== 10 ||
                boundsMiddle.tweenType !== "motion object" || Number(boundsMiddle.startFrame) !== 0 ||
                boundsMiddle.elements[0].libraryItem.name !== "motion_bounds_box") {
                throw new Error("Bounds Motion span readback differs");
            }
            // The sampled frames must cross the symbol origin; the span-start element matrix stays at 40.
            hostTimeline.currentFrame = 7;
            var boundsCross = hostTimeline.layers[0].frames[7].elements[0];
            if (!(Number(boundsCross.x) < 0)) throw new Error("Bounds Motion does not cross the symbol origin at frame 7");
            rows.push(["tween", "smoke_motion_bounds", boundsSpan.tweenType, boundsSpan.duration,
                boundsMiddle.tweenType, boundsMiddle.startFrame, boundsCross.x, "",
                hostTimeline.layers[0].frames[10].tweenType, boundsSpan.motionTweenRotate,
                boundsSpan.motionTweenRotateTimes, ""].join("\\t"));
            doc.exitEditMode();
            timeline = doc.getTimeline();
            // A static stage placement; the Graphic plays the host's eleven local frames.
            timeline.layers[0].name = "smoke_motion_bounds";
            timeline.currentLayer = 0;
            timeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 150, y: 40}, "motion_bounds_host")) throw new Error("Could not place the bounds host");
            timeline.insertFrames(10, false, 0);
            // An empty locked layer proves the lock invariant compares a true lock, not two zeroes.
            timeline.addNewLayer("BoundsLocked", "normal", true);
            var lockedLayer = null, boundsStageIndex = -1;
            for (var layerScan = 0; layerScan < timeline.layers.length; layerScan++) {
                if (String(timeline.layers[layerScan].name) === "BoundsLocked") lockedLayer = timeline.layers[layerScan];
                if (String(timeline.layers[layerScan].name) === "smoke_motion_bounds") boundsStageIndex = layerScan;
            }
            if (!lockedLayer) throw new Error("Bounds fixture locked layer is missing");
            lockedLayer.locked = true;
            if (lockedLayer.locked !== true) throw new Error("Bounds fixture lock readback differs");
            if (boundsStageIndex < 0) throw new Error("Bounds fixture stage layer is missing");
            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
        } catch (error) { operationError = String(error); }
        finally {
            try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); }
            catch (error) { restoreError = String(error); }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        fl.setActiveWindow(doc);
        // Leave one stage element selected so the export-state assertion compares a non-empty
        // selection through the disposable copy; an empty selection would not exercise it.
        timeline.currentLayer = boundsStageIndex;
        timeline.currentFrame = 0;
        doc.selection = [timeline.layers[boundsStageIndex].frames[0].elements[0]];
        if (!doc.selection || doc.selection.length !== 1) throw new Error("Bounds fixture selection readback differs");
        if (String(doc.selection[0].elementType) !== "instance" || !doc.selection[0].libraryItem ||
            String(doc.selection[0].libraryItem.name) !== "motion_bounds_host") {
            throw new Error("Bounds fixture selection readback differs");
        }
        return rows.join("\\n");
    })()`;
}

/**
 * Builds the Motion color-effect fixture: three constant effects (start keyframe only) and three
 * effects that differ on the span's terminal keyframe, one layer each for tint, brightness and
 * advanced. Every authored color state the export branches on is read back and asserted here.
 * @param pathURI Exact disposable document URI.
 * @param stage Stage dimensions and frame rate.
 * @returns JSFL source that creates the fixture and returns its readback rows.
 */
function buildMotionColorFixtureCode(pathURI, stage) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active Motion color smoke document");
        /**
         * Tells whether the library already holds an item.
         * @param name Library item name.
         * @returns True when the item exists.
         */
        function hasLibraryItem(name) {
            var items = doc.library.items || [];
            for (var scanIndex = 0; scanIndex < items.length; scanIndex++) {
                if (items[scanIndex] && String(items[scanIndex].name) === String(name)) return true;
            }
            return false;
        }
        /**
         * Applies a tint through the inspector path (direct writes do not take).
         * @param element Instance element.
         * @param percent Tint percent.
         * @returns Nothing.
         */
        function applyTint(element, percent) {
            doc.selectNone(); element.selected = true; doc.setInstanceTint("#FF0000", percent); doc.selectNone();
        }
        /**
         * Applies brightness through the inspector path.
         * @param element Instance element.
         * @param percent Brightness percent.
         * @returns Nothing.
         */
        function applyBrightness(element, percent) {
            doc.selectNone(); element.selected = true; doc.setInstanceBrightness(percent); doc.selectNone();
        }
        /**
         * Applies an advanced effect by direct field writes; the red offset keeps it visible on the
         * black box.
         * @param element Instance element.
         * @param redPercent Red channel percent.
         * @param redAmount Red channel offset.
         * @returns Nothing.
         */
        function applyAdvanced(element, redPercent, redAmount) {
            element.colorMode = "advanced";
            element.colorRedPercent = redPercent;
            element.colorGreenPercent = 20;
            element.colorBluePercent = 20;
            element.colorRedAmount = redAmount;
        }
        /**
         * Reads one frame element's color mode (inapplicable color fields throw if read).
         * @param targetTimeline Timeline holding the span.
         * @param layerIndex Zero-based layer.
         * @param frameIndex Zero-based frame.
         * @returns Color mode string.
         */
        function colorModeAt(targetTimeline, layerIndex, frameIndex) {
            targetTimeline.currentFrame = frameIndex;
            var frameData = targetTimeline.layers[layerIndex].frames[frameIndex];
            var element = frameData && frameData.elements && frameData.elements[0];
            return element ? String(element.colorMode || "none") : "none";
        }
        doc.backgroundColor = "#FFFFFF"; doc.width = ${stage.width}; doc.height = ${stage.height}; doc.frameRate = ${stage.frameRate};
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null, rows = [];
        fill.style = "solid"; fill.color = "#000000"; stroke.style = "noStroke";
        try {
            doc.setCustomFill(fill); doc.setCustomStroke(stroke);
            if (!hasLibraryItem("motion_color_box") && !doc.library.addNewItem("graphic", "motion_color_box")) throw new Error("Could not create motion_color_box");
            doc.library.editItem("motion_color_box");
            doc.addNewRectangle({left: 0, top: 0, right: 40, bottom: 20}, 0, false, true);
            // Read the drawing state back: the toolbar stroke style does not read back as set.
            var box = doc.getTimeline().layers[0].frames[0].elements[0];
            var rawBox = box.contours ? box : box.shape, boxFills = [];
            for (var boxContour = 0; boxContour < rawBox.contours.length; boxContour++) {
                var contour = rawBox.contours[boxContour], firstEdge = contour.getHalfEdge(), edge = firstEdge, guard = 0;
                if (contour.interior && contour.fill && contour.fill.style === "solid") boxFills.push(String(contour.fill.color));
                while (edge) {
                    var edgeStroke = edge.getEdge().stroke;
                    if (edgeStroke && edgeStroke.style !== "noStroke") throw new Error("Motion color box still has a stroke: " + edgeStroke.style);
                    edge = edge.getNext();
                    if (!edge || String(edge.id) === String(firstEdge.id) || guard++ > 128) break;
                }
            }
            if (boxFills.join(",") !== "#000000") throw new Error("Motion color box fill readback differs: " + boxFills.join(","));
            doc.exitEditMode();
            timeline = doc.getTimeline();
            // A "change" layer sets a different effect on the terminal keyframe; the span XML carries
            // only the start value (readback), and a hold layer leaves the terminal keyframe at "none".
            var definitions = [
                { layer: "smoke_motion_tint_hold", y: 35, mode: "tint", change: false },
                { layer: "smoke_motion_brightness_hold", y: 105, mode: "brightness", change: false },
                { layer: "smoke_motion_advanced_hold", y: 175, mode: "advanced", change: false },
                { layer: "smoke_motion_tint_change", y: 245, mode: "tint", change: true },
                { layer: "smoke_motion_brightness_change", y: 315, mode: "brightness", change: true },
                { layer: "smoke_motion_advanced_change", y: 385, mode: "advanced", change: true }
            ];
            for (var definitionIndex = 0; definitionIndex < definitions.length; definitionIndex++) {
                var definition = definitions[definitionIndex];
                if (definitionIndex === 0) timeline.layers[0].name = definition.layer;
                else timeline.addNewLayer(definition.layer, "normal", true);
                var layerIndex = -1;
                for (var layerScan = 0; layerScan < timeline.layers.length; layerScan++) {
                    if (timeline.layers[layerScan].name === definition.layer) layerIndex = layerScan;
                }
                if (layerIndex < 0) throw new Error("Missing Motion color layer " + definition.layer);
                timeline.currentLayer = layerIndex;
                timeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x: 60, y: definition.y}, "motion_color_box")) throw new Error("Could not place " + definition.layer);
                timeline.insertKeyframe(10);
                timeline.createMotionObject(0, 11);
                timeline.currentFrame = 0;
                var startElement = timeline.layers[layerIndex].frames[0].elements[0];
                if (definition.mode === "tint") applyTint(startElement, 60);
                else if (definition.mode === "brightness") applyBrightness(startElement, 40);
                else applyAdvanced(startElement, 80, 100);
                if (definition.change) {
                    timeline.currentFrame = 10;
                    var endElement = timeline.layers[layerIndex].frames[10].elements[0];
                    if (definition.mode === "tint") applyTint(endElement, 20);
                    else if (definition.mode === "brightness") applyBrightness(endElement, -40);
                    else applyAdvanced(endElement, 20, 40);
                }
                var layer = timeline.layers[layerIndex], span = layer.frames[0], middle = layer.frames[5], terminal = layer.frames[10];
                if (span.tweenType !== "motion object" || Number(span.duration) !== 10 || terminal.tweenType !== "motion object") {
                    throw new Error("Motion color span readback differs on " + definition.layer);
                }
                // A color effect on the span start holds through every span frame (no DOM interpolation).
                for (var frameIndex = 0; frameIndex < 10; frameIndex++) {
                    if (colorModeAt(timeline, layerIndex, frameIndex) !== definition.mode) {
                        throw new Error(definition.layer + " lost its color effect at frame " + frameIndex);
                    }
                }
                // A hold span leaves its terminal keyframe plain; a change span keeps its own effect.
                var terminalMode = colorModeAt(timeline, layerIndex, 10), expectedMode = definition.change ? definition.mode : "none";
                if (terminalMode !== expectedMode) throw new Error(definition.layer + " terminal color mode " + terminalMode + " differs from " + expectedMode);
                timeline.currentFrame = 0;
                startElement = timeline.layers[layerIndex].frames[0].elements[0];
                if (definition.mode === "tint" &&
                    (Math.abs(Number(startElement.tintPercent) - 60) > 0.001 || String(startElement.tintColor).toUpperCase() !== "#FF0000")) {
                    throw new Error(definition.layer + " tint readback differs: " + startElement.tintColor + " " + startElement.tintPercent);
                }
                if (definition.mode === "brightness" && Math.abs(Number(startElement.brightness) - 40) > 0.001) {
                    throw new Error(definition.layer + " brightness readback differs: " + startElement.brightness);
                }
                if (definition.mode === "advanced" &&
                    (Math.abs(Number(startElement.colorRedPercent) - 80) > 0.001 || Math.abs(Number(startElement.colorRedAmount) - 100) > 0.001)) {
                    throw new Error(definition.layer + " advanced readback differs: " + startElement.colorRedPercent + " " + startElement.colorRedAmount);
                }
                // The Motion XML owns the color channel; its id differs per effect.
                var channelId = definition.mode === "tint" ? "Tint_Amount" : definition.mode === "brightness" ? "Brightness_Amount" : "AdvClr_R_Pct";
                timeline.currentLayer = layerIndex;
                timeline.currentFrame = 0;
                timeline.setSelectedFrames(0, 1);
                var xml = String(timeline.layers[layerIndex].frames[0].getMotionObjectXML());
                if (xml.indexOf('id="' + channelId + '"') < 0) throw new Error(definition.layer + " Motion XML has no " + channelId);
                timeline.currentFrame = 5;
                var middleElement = timeline.layers[layerIndex].frames[5].elements[0];
                rows.push(["tween", definition.layer, span.tweenType, span.duration, middle.tweenType, middle.startFrame,
                    middleElement.rotation, middleElement.scaleX, terminal.tweenType, span.motionTweenRotate,
                    span.motionTweenRotateTimes, "", "", "", "", "", "", ""].join("\\t"));
            }
            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
        } catch (error) { operationError = String(error); }
        finally {
            try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); }
            catch (error) { restoreError = String(error); }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        fl.setActiveWindow(doc);
        return rows.join("\\n");
    })()`;
}

/**
 * Builds the tween fixture document JSFL: classic tween layers, plus the Shape and Motion spans
 * when the fixture asks for them.
 * @param pathURI Exact disposable document URI.
 * @param stage Fixture stage dimensions and frame rate.
 * @param fixture Layer layout, specs and expectations for this document.
 * @returns JSFL source that creates the fixture and returns the readback rows.
 */
export function buildTweenFixtureCode(pathURI, stage, fixture) {
    if (fixture.motionBounds) {
        return buildMotionBoundsFixtureCode(pathURI, stage);
    }
    if (fixture.motionEdges) {
        return buildMotionEdgesFixtureCode(pathURI, stage);
    }
    if (fixture.motionColorEffects) {
        return buildMotionColorFixtureCode(pathURI, stage);
    }
    const [baseLayer, ...extraLayers] = fixture.specs.map(({ layer }) => layer);
    const specs = fixture.specs.map((spec) => ({ ...spec, keys: tweenKeysForExport(spec) }));
    // Only the items a spec names are created, so a plain fixture still builds one symbol. `layers`
    // is one rectangle list per symbol layer; a second layer keeps its rectangle a separate contour,
    // while two rectangles on one layer merge into one multi-contour shape that extraction rejects.
    // `frames` extends the held content, and `blankFirstFrames` leaves that many empty local frames
    // before it.
    const itemLayers = {
        tween_box_alt: { layers: [[[0, 0, 40, 20]]] },
        tween_box_pair: { layers: [[[0, 0, 40, 20]], [[50, 0, 90, 20]]] },
        // The compact ease fixture's own symbol, so its target has exactly one placement.
        tween_box_plain: { layers: [[[0, 0, 40, 20]]] },
        // A one-frame inner box for the nested instance-alpha bands.
        tween_alpha_inner: { layers: [[[0, 0, 40, 20]]] },
        // Blank local frame 0 then the box through the last exported frame, so the authoring preview
        // never wraps the Graphic (it blanks a looped Graphic after its first pass).
        tween_empty_first: { layers: [[[0, 0, 40, 20]]], frames: 11, blankFirstFrames: 1 },
        // Long enough for a single-frame remap to reach past a short exposure.
        tween_box_long7: { layers: [[[0, 0, 40, 20]]], frames: 7 },
        // Multi-frame stage targets: the same box held on three local frames, one Graphic and one
        // MovieClip, so the hold pseudo-span shares an instance row with its `tm`.
        tween_hold_g3: { layers: [[[0, 0, 40, 20]]], frames: 3 },
        tween_hold_mc3: { layers: [[[0, 0, 40, 20]]], frames: 3, itemType: "movie clip" },
        // The item swapped in at an alpha span's end keyframe; a different length proves the row.
        tween_hold_mc5: { layers: [[[0, 0, 40, 20]]], frames: 5, itemType: "movie clip" },
    };
    const itemNames = new Set();
    for (const spec of specs) {
        if (spec.item && spec.item !== "tween_box") {
            itemNames.add(spec.item);
        }
        if (spec.endSwapItem) {
            itemNames.add(spec.endSwapItem);
        }
        for (const key of spec.keys ?? []) {
            if (key.libraryItem) {
                itemNames.add(key.libraryItem);
            }
        }
    }
    const extraItems = [...itemNames].map((name) => {
        const entry = itemLayers[name];
        if (!entry) {
            throw new Error(`unknown tween fixture item: ${name}`);
        }
        return { name, ...entry };
    });
    // Multi-frame Graphics with an inner Classic tween, played by the stage instance.
    const innerSpecs = specs.filter((spec) => spec.inner).map((spec) => spec.inner);
    // Emit authoring blocks only for fixtures that need them, so a plain document stays one symbol.
    const swapCode = specs.some((spec) => (spec.keys ?? []).some((key) => key.libraryItem))
        ? `                        if (keySpec.libraryItem) {
                            // Verified Animate swap API: select exactly one instance, then swap its item.
                            doc.selectNone();
                            doc.selection = [timeline.layers[index].frames[keySpec.frame].elements[0]];
                            doc.swapElement(keySpec.libraryItem);
                        }
`
        : "";
    // An end-keyframe item swap authors the new item on the span's terminal key: the probe
    // (docs/animate-quirks.md) swapped first and set the alpha on the swapped instance after.
    const endSwapCode = specs.some((spec) => spec.endSwapItem)
        ? `                    if (spec.endSwapItem) {
                        var swapSpec = spec.spans[spec.spans.length - 1];
                        timeline.currentLayer = index;
                        timeline.currentFrame = swapSpec.end;
                        var swapTarget = timeline.layers[index].frames[swapSpec.end].elements[0];
                        if (!swapTarget || !swapTarget.libraryItem ||
                            String(swapTarget.libraryItem.name) === String(spec.endSwapItem)) {
                            throw new Error(spec.layer + " end swap target differs");
                        }
                        doc.selectNone();
                        doc.selection = [swapTarget];
                        doc.swapElement(spec.endSwapItem);
                        doc.selectNone();
                        var swappedTarget = timeline.layers[index].frames[swapSpec.end].elements[0];
                        if (!swappedTarget || !swappedTarget.libraryItem ||
                            String(swappedTarget.libraryItem.name) !== String(spec.endSwapItem)) {
                            throw new Error(spec.layer + " end swap readback differs");
                        }
                        if (spec.endSwapAlpha !== undefined) {
                            setElementAlpha(swappedTarget, spec.endSwapAlpha, spec.layer + " end swap");
                        }
                    }
`
        : "";
    const colorCode = specs.some((spec) => (spec.colorFrames ?? []).length > 0)
        ? `                // Held-frame color effects: author a keyframe at the frame, then give it an alpha effect.
                var colorFrames = spec.colorFrames || [];
                for (var colorIndex = 0; colorIndex < colorFrames.length; colorIndex++) {
                    var colorFrame = colorFrames[colorIndex];
                    timeline.currentFrame = colorFrame;
                    var colorFrameData = timeline.layers[index].frames[colorFrame];
                    // Only split a held exposure; an authored keyframe is already isolated.
                    if (colorFrameData.startFrame !== colorFrame) {
                        timeline.insertKeyframe(colorFrame);
                        colorFrameData = timeline.layers[index].frames[colorFrame];
                    }
                    var colorElement = colorFrameData.elements[0];
                    if (!colorElement) throw new Error("Color-effect frame " + colorFrame + " has no element");
                    // A red-channel advanced effect stays unsupported (an alpha-only advanced
                    // effect can normalize to colorMode "alpha", which the exporter now supports).
                    colorElement.colorMode = "advanced";
                    colorElement.colorRedPercent = 80;
                }
`
        : "";
    // Static nesting: the stage instance is a one-frame Outer graphic that contains one Inner rectangle.
    const containerCode = specs.some((spec) => spec.container)
        ? `                if (spec.container) {
                    if (!hasLibraryItem(spec.container) && !doc.library.addNewItem("graphic", spec.container)) throw new Error("Could not create " + spec.container);
                    doc.library.editItem(spec.container);
                    if (!doc.library.addItemToDocument({x: 0, y: 0}, specItem)) throw new Error("Could not place " + specItem + " in " + spec.container);
                    if (spec.containerAlpha !== undefined) {
                        var containerElement = doc.getTimeline().layers[0].frames[0].elements[0];
                        doc.selectNone();
                        containerElement.selected = true;
                        doc.setInstanceAlpha(spec.containerAlpha);
                        doc.selectNone();
                        if (containerElement.colorMode !== "alpha" ||
                            Math.abs(Number(containerElement.colorAlphaPercent) - spec.containerAlpha) > 0.001) {
                            throw new Error(spec.container + " inner alpha readback differs");
                        }
                    }
                    doc.exitEditMode();
                    timeline = doc.getTimeline();
                    specItem = spec.container;
                }
`
        : "";
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active tween smoke document");
        /**
         * Tells whether the library already holds an item. A retried fixture must not call
         * addNewItem for an existing name: Animate raises a modal "name already in use" dialog.
         * @param name Library item name.
         * @returns True when the item exists.
         */
        function hasLibraryItem(name) {
            var items = doc.library.items || [];
            for (var scanIndex = 0; scanIndex < items.length; scanIndex++) {
                if (items[scanIndex] && String(items[scanIndex].name) === String(name)) return true;
            }
            return false;
        }
        /**
         * Applies instance alpha through the inspector path and asserts its readback.
         * @param element Instance element to change.
         * @param percent Alpha percent.
         * @param label Fixture label for errors.
         * @returns Nothing.
         */
        function setElementAlpha(element, percent, label) {
            if (!element) throw new Error(label + " has no element");
            doc.selectNone();
            element.selected = true;
            doc.setInstanceAlpha(percent);
            doc.selectNone();
            if (element.colorMode !== "alpha" ||
                Math.abs(Number(element.colorAlphaPercent) - percent) > 0.001) {
                throw new Error(label + " alpha readback differs: " + element.colorMode + " " + element.colorAlphaPercent);
            }
        }
        doc.backgroundColor = "#FFFFFF"; doc.width = ${stage.width}; doc.height = ${stage.height}; doc.frameRate = ${stage.frameRate};
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null, rows = [];
        fill.style = "solid"; fill.color = "#000000"; stroke.style = "noStroke";
        try {
            doc.setCustomFill(fill); doc.setCustomStroke(stroke);
            if (!hasLibraryItem("tween_box") && !doc.library.addNewItem("graphic", "tween_box")) throw new Error("Could not create tween_box");
            doc.library.editItem("tween_box");
            doc.addNewRectangle({left: 0, top: 0, right: 40, bottom: 20}, 0, false, true);
            // The toolbar stroke style does not read back as set; verify the drawn rectangle instead (solid black, no stroke).
            var box = doc.getTimeline().layers[0].frames[0].elements[0], rawBox = box.contours ? box : box.shape, boxFills = [];
            for (var boxContour = 0; boxContour < rawBox.contours.length; boxContour++) {
                var contour = rawBox.contours[boxContour], firstEdge = contour.getHalfEdge(), edge = firstEdge, guard = 0;
                if (contour.interior && contour.fill && contour.fill.style === "solid") boxFills.push(String(contour.fill.color));
                while (edge) {
                    var edgeStroke = edge.getEdge().stroke;
                    if (edgeStroke && edgeStroke.style !== "noStroke") throw new Error("Tween box still has a stroke: " + edgeStroke.style);
                    edge = edge.getNext();
                    if (!edge || String(edge.id) === String(firstEdge.id) || guard++ > 128) break;
                }
            }
            if (boxFills.join(",") !== "#000000") throw new Error("Tween box fill readback differs: " + boxFills.join(","));
            doc.exitEditMode();
            var innerSpecs = ${JSON.stringify(innerSpecs)};
            for (var innerIndex = 0; innerIndex < innerSpecs.length; innerIndex++) {
                var innerSpec = innerSpecs[innerIndex];
                if (!hasLibraryItem(innerSpec.name) && !doc.library.addNewItem("graphic", innerSpec.name)) throw new Error("Could not create " + innerSpec.name);
                doc.library.editItem(innerSpec.name);
                var innerTimeline = doc.getTimeline();
                innerTimeline.currentLayer = 0;
                innerTimeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x: innerSpec.x, y: innerSpec.y}, "tween_box")) throw new Error("Could not place inner tween target");
                innerTimeline.insertKeyframe(innerSpec.frames - 1);
                innerTimeline.currentFrame = innerSpec.frames - 1;
                var innerEnd = innerTimeline.layers[0].frames[innerSpec.frames - 1].elements[0];
                innerEnd.x = innerSpec.endX;
                innerEnd.y = innerSpec.endY;
                innerTimeline.currentLayer = 0;
                innerTimeline.createMotionTween(0, innerSpec.frames - 1);
                doc.exitEditMode();
            }
            timeline = doc.getTimeline();
            var extraItems = ${JSON.stringify(extraItems)};
            for (var extraItemIndex = 0; extraItemIndex < extraItems.length; extraItemIndex++) {
                var extraItem = extraItems[extraItemIndex];
                if (!hasLibraryItem(extraItem.name) && !doc.library.addNewItem(extraItem.itemType || "graphic", extraItem.name)) throw new Error("Could not create " + extraItem.name);
                doc.library.editItem(extraItem.name);
                var itemTimeline = doc.getTimeline();
                if (extraItem.frames) itemTimeline.insertFrames(extraItem.frames - 1);
                // A symbol whose local first frames stay empty: extend the blank exposure, then draw
                // the content on the first non-blank keyframe.
                var itemContentFrame = extraItem.blankFirstFrames || 0;
                if (itemContentFrame > 0) itemTimeline.insertKeyframe(itemContentFrame);
                itemTimeline.currentFrame = itemContentFrame;
                for (var itemLayerIndex = 0; itemLayerIndex < extraItem.layers.length; itemLayerIndex++) {
                    var itemRectangles = extraItem.layers[itemLayerIndex];
                    if (itemLayerIndex > 0) {
                        var itemLayerName = extraItem.name + " " + itemLayerIndex;
                        itemTimeline.addNewLayer(itemLayerName, "normal", true);
                        var itemLayer = -1;
                        for (var itemScan = 0; itemScan < itemTimeline.layers.length; itemScan++) {
                            if (itemTimeline.layers[itemScan].name === itemLayerName) itemLayer = itemScan;
                        }
                        if (itemLayer < 0) throw new Error("Could not add item layer " + itemLayerName);
                        itemTimeline.currentLayer = itemLayer;
                        itemTimeline.currentFrame = itemContentFrame;
                    }
                    for (var extraRectIndex = 0; extraRectIndex < itemRectangles.length; extraRectIndex++) {
                        var extraRect = itemRectangles[extraRectIndex];
                        doc.addNewRectangle({left: extraRect[0], top: extraRect[1], right: extraRect[2], bottom: extraRect[3]}, 0, false, true);
                    }
                }
                doc.exitEditMode();
            }
            timeline = doc.getTimeline();
            timeline.layers[0].name = ${JSON.stringify(baseLayer)};
            var extraLayers = ${JSON.stringify(extraLayers)};
            for (var extraIndex = 0; extraIndex < extraLayers.length; extraIndex++) timeline.addNewLayer(extraLayers[extraIndex], "normal", true);
            var specs = ${JSON.stringify(specs)};
            for (var specIndex = 0; specIndex < specs.length; specIndex++) {
                var spec = specs[specIndex], index = -1;
                for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
                    if (timeline.layers[layerIndex].name === spec.layer) index = layerIndex;
                }
                if (index < 0) throw new Error("Missing tween layer " + spec.layer);
                if (spec.overlayOnly) {
                    // A static raw shape on its own layer that overlaps another band, so the export's
                    // element order can be compared on every frame. Lower layer index draws in front.
                    timeline.currentLayer = index;
                    timeline.currentFrame = 0;
                    timeline.insertFrames(${TWEEN_FRAME_COUNT - 1}, false, 0);
                    fill.color = spec.overlayColor;
                    doc.setCustomFill(fill);
                    doc.addNewRectangle({left: spec.overlayRect[0], top: spec.overlayRect[1],
                        right: spec.overlayRect[2], bottom: spec.overlayRect[3]}, 0, false, true);
                    var overlayElement = timeline.layers[index].frames[0].elements[0];
                    var overlayEdges = overlayElement && (overlayElement.contours || overlayElement.shape).contours;
                    for (var overlayContour = 0; overlayEdges && overlayContour < overlayEdges.length; overlayContour++) {
                        var overlayEdge = overlayEdges[overlayContour].getHalfEdge(), overlayFirst = overlayEdge && overlayEdge.id;
                        for (var overlayStep = 0; overlayEdge && overlayStep < 128; overlayStep++) {
                            var overlayStroke = overlayEdge.getEdge().stroke;
                            if (overlayStroke && overlayStroke.style !== "noStroke") throw new Error(spec.layer + " overlay has a stroke");
                            overlayEdge = overlayEdge.getNext();
                            if (overlayEdge && String(overlayEdge.id) === String(overlayFirst)) break;
                        }
                    }
                    if (!overlayElement ||
                        Math.abs(overlayElement.left - spec.overlayRect[0]) > 0.5 ||
                        Math.abs(overlayElement.top - spec.overlayRect[1]) > 0.5 ||
                        Math.abs(overlayElement.width - (spec.overlayRect[2] - spec.overlayRect[0])) > 0.5 ||
                        Math.abs(overlayElement.height - (spec.overlayRect[3] - spec.overlayRect[1])) > 0.5) {
                        throw new Error(spec.layer + " overlay bounds differ: " + overlayElement.left + "," +
                            overlayElement.top + " " + overlayElement.width + "x" + overlayElement.height);
                    }
                    var overlayTarget = -1;
                    for (var orderIndex = 0; orderIndex < timeline.layers.length; orderIndex++) {
                        if (timeline.layers[orderIndex].name === spec.overlayOf) overlayTarget = orderIndex;
                    }
                    if (overlayTarget < 0) throw new Error("Missing overlay target " + spec.overlayOf);
                    if ((index < overlayTarget) !== (spec.overlayInFront === true)) {
                        throw new Error(spec.layer + " stack order differs: " + index + "/" + overlayTarget);
                    }
                    fill.color = "#000000";
                    doc.setCustomFill(fill);
                    continue;
                }
                var stage = timeline, stageLayer = index;
                if (spec.wrapper) {
                    if (!hasLibraryItem(spec.wrapper) && !doc.library.addNewItem("graphic", spec.wrapper)) throw new Error("Could not create tween wrapper");
                    doc.library.editItem(spec.wrapper);
                    timeline = doc.getTimeline();
                    index = 0;
                }
                var specItem = spec.inner ? spec.inner.name : (spec.item || "tween_box");
${containerCode}                var startFrame = spec.startFrame || 0;
                timeline.currentLayer = index;
                if (startFrame > 0) {
                    // A new layer holds one frame, so extend it before moving the playhead later.
                    timeline.insertFrames(${TWEEN_FRAME_COUNT - 1}, false, 0);
                    timeline.currentFrame = startFrame;
                    timeline.insertBlankKeyframe(startFrame);
                } else {
                    timeline.currentFrame = 0;
                }
                if (!doc.library.addItemToDocument({x: spec.x, y: spec.y}, specItem)) throw new Error("Could not place " + specItem);
                // The inspector path ("alpha" colorMode) is what the exporter supports; a direct
                // colorAlphaPercent write reads "advanced", which stays a color-effect.
                var startAlphaValue = spec.alphaStart !== undefined ? spec.alphaStart : spec.alpha;
                if (startAlphaValue !== undefined) {
                    setElementAlpha(timeline.layers[index].frames[startFrame].elements[0], startAlphaValue,
                        spec.layer + " start");
                }
                // Hold a late static layer's content through the exported range.
                if (startFrame > 0) timeline.insertFrames(${TWEEN_FRAME_COUNT - 1} - startFrame, false, startFrame);
                if (spec.startRotation !== undefined) timeline.layers[index].frames[startFrame].elements[0].rotation = spec.startRotation;
                // Read before the tween exists: a tween span's elements[0] reflects the playhead, not frame 0.
                var startRotationRead = spec.startRotation !== undefined ? timeline.layers[index].frames[startFrame].elements[0].rotation : "";
                if (spec.firstFrame !== undefined || spec.loop !== undefined) {
                    // Graphic playback is authored on the keyframe instance; a tween does not change it
                    // and each keyframe restarts there (probe, docs/animate-quirks.md).
                    var placedPlayback = timeline.layers[index].frames[startFrame].elements[0];
                    if (spec.firstFrame !== undefined) placedPlayback.firstFrame = spec.firstFrame;
                    if (spec.loop !== undefined) placedPlayback.loop = spec.loop;
                    if ((spec.firstFrame !== undefined && Number(placedPlayback.firstFrame) !== Number(spec.firstFrame)) ||
                        (spec.loop !== undefined && String(placedPlayback.loop) !== String(spec.loop))) {
                        throw new Error("Graphic playback did not stick on " + spec.layer);
                    }
                }
                if (spec.static || (spec.inner && !spec.spans)) {
                    // No stage tween: a static layer or a Graphic whose own timeline animates.
                    if (startFrame === 0) timeline.insertFrames(${TWEEN_FRAME_COUNT - 1}, false, 0);
                    // An exposure that stops before the last exported frame ends its run there.
                    if (spec.endFrame !== undefined && spec.endFrame < ${TWEEN_FRAME_COUNT - 1}) {
                        timeline.insertBlankKeyframe(spec.endFrame + 1);
                    }
                    if (spec.inner || spec.firstFrame !== undefined || spec.loop !== undefined) {
                        var playbackElement = timeline.layers[index].frames[startFrame].elements[0];
                        if (spec.firstFrame !== undefined) playbackElement.firstFrame = spec.firstFrame;
                        if (spec.loop !== undefined) playbackElement.loop = spec.loop;
                    }
                } else if (spec.spans) {
                    // Multi/partial-span fixture: author every keyframe pose first, then one tween per span.
                    var keySpecs = spec.keys || [];
                    for (var keyIndex = 0; keyIndex < keySpecs.length; keyIndex++) {
                        var keySpec = keySpecs[keyIndex];
                        timeline.currentFrame = keySpec.frame;
                        // The placement already starts a keyframe at frame 0; inserting one there
                        // pushes the original element to frame 1 and breaks the held lead run.
                        if (keySpec.frame !== 0) timeline.insertKeyframe(keySpec.frame);
                        var keyElement = timeline.layers[index].frames[keySpec.frame].elements[0];
                        if (keySpec.rotation !== undefined) keyElement.rotation = keySpec.rotation;
                        if (keySpec.scale !== undefined) { keyElement.scaleX = keySpec.scale; keyElement.scaleY = keySpec.scale; }
                        if (keySpec.x !== undefined) keyElement.x = keySpec.x;
                        if (keySpec.y !== undefined) keyElement.y = keySpec.y;
                        // A relative move keeps the fixture independent of Animate's placement offset
                        // (addItemToDocument centers the box, so element.x is not the requested x).
                        if (keySpec.dx !== undefined) keyElement.x = keyElement.x + keySpec.dx;
                        if (keySpec.dy !== undefined) keyElement.y = keyElement.y + keySpec.dy;
                        if (keySpec.alpha !== undefined) {
                            setElementAlpha(keyElement, keySpec.alpha, spec.layer + " key " + keySpec.frame);
                        }
${swapCode}                    }
${endSwapCode}                    for (var tweenSpanIndex = 0; tweenSpanIndex < spec.spans.length; tweenSpanIndex++) {
                        var spanSpec = spec.spans[tweenSpanIndex];
                        timeline.currentLayer = index;
                        timeline.createMotionTween(spanSpec.start, spanSpec.end);
                        var spanKeyframe = timeline.layers[index].frames[spanSpec.start];
                        spanKeyframe.tweenEasing = spanSpec.ease;
                        if (spanSpec.rotateMode !== undefined) {
                            spanKeyframe.motionTweenRotate = spanSpec.rotateMode;
                            if (spanSpec.times !== undefined) spanKeyframe.motionTweenRotateTimes = spanSpec.times;
                        }
                    }
                } else {
                    timeline.insertKeyframe(${TWEEN_FRAME_COUNT - 1});
                    timeline.currentFrame = ${TWEEN_FRAME_COUNT - 1};
                    var end = timeline.layers[index].frames[${TWEEN_FRAME_COUNT - 1}].elements[0];
                    end.rotation = spec.rotation; end.scaleX = spec.scale; end.scaleY = spec.scale; end.x = spec.endX; end.y = spec.endY;
                    if (spec.alphaEnd !== undefined) {
                        setElementAlpha(end, spec.alphaEnd, spec.layer + " end");
                    }
                    timeline.currentLayer = index;
                    timeline.createMotionTween(0, ${TWEEN_FRAME_COUNT - 1});
                    timeline.layers[index].frames[0].tweenEasing = spec.ease;
                    if (spec.customEase) {
                        // A shared all curve vs a per-property color curve, proven by the Ticket 04
                        // custom-ease probe (hasCustomEase true; useSingleEaseCurve true / false).
                        var customFrame = timeline.layers[index].frames[0];
                        var customPoints = [{x: 0, y: 0}, {x: 0.2, y: 0.1}, {x: 0.8, y: 0.95}, {x: 1, y: 1}];
                        customFrame.hasCustomEase = true;
                        if (spec.customEase === "color") {
                            customFrame.useSingleEaseCurve = false;
                            customFrame.setCustomEase("color", customPoints);
                        } else {
                            customFrame.useSingleEaseCurve = true;
                            customFrame.setCustomEase("all", customPoints);
                        }
                        customFrame.hasCustomEase = true;
                    }
                    if (spec.rotateMode !== undefined) {
                        timeline.layers[index].frames[0].motionTweenRotate = spec.rotateMode;
                        if (spec.times !== undefined) timeline.layers[index].frames[0].motionTweenRotateTimes = spec.times;
                    }
                }
${colorCode}                if (!spec.noReadback) {
                    timeline.currentFrame = 5;
                    var span = timeline.layers[index].frames[0], middle = timeline.layers[index].frames[5], middleElement = middle.elements[0];
                    // Read the alpha endpoints at their own playheads: a tween span's elements[0]
                    // otherwise reflects the current playhead. The row keeps these columns for every
                    // fixture; only alpha/custom fixtures assert them.
                    timeline.currentFrame = startFrame;
                    var alphaStartElement = timeline.layers[index].frames[startFrame].elements[0];
                    var alphaStartMode = alphaStartElement ? String(alphaStartElement.colorMode || "") : "";
                    var alphaStartPercent = alphaStartElement && alphaStartElement.colorAlphaPercent !== undefined
                        ? String(alphaStartElement.colorAlphaPercent) : "";
                    timeline.currentFrame = ${TWEEN_FRAME_COUNT - 1};
                    var alphaEndFrame = timeline.layers[index].frames[${TWEEN_FRAME_COUNT - 1}];
                    var alphaEndElement = alphaEndFrame && alphaEndFrame.elements && alphaEndFrame.elements[0];
                    var alphaEndMode = alphaEndElement ? String(alphaEndElement.colorMode || "") : "";
                    var alphaEndPercent = alphaEndElement && alphaEndElement.colorAlphaPercent !== undefined
                        ? String(alphaEndElement.colorAlphaPercent) : "";
                    // Start and end keyframe registration points, for a band whose span moves the instance.
                    var positionRead = alphaStartElement && alphaEndElement
                        ? [alphaStartElement.x, alphaStartElement.y, alphaEndElement.x, alphaEndElement.y].join("\\t") : "";
                    timeline.currentFrame = 5;
                    var easeFrame = timeline.layers[index].frames[startFrame];
                    var customEaseRead = easeFrame ? String(easeFrame.hasCustomEase) : "";
                    var singleEaseRead = easeFrame ? String(easeFrame.useSingleEaseCurve) : "";
                    rows.push(["tween", spec.layer, span.tweenType, span.duration, middle.tweenType, middle.startFrame,
                        middleElement.rotation, middleElement.scaleX, timeline.layers[index].frames[${TWEEN_FRAME_COUNT - 1}].tweenType,
                        span.motionTweenRotate, span.motionTweenRotateTimes, startRotationRead,
                        alphaStartMode, alphaStartPercent, alphaEndMode, alphaEndPercent, customEaseRead,
                        singleEaseRead, positionRead].join("\\t"));
                }
                if (spec.wrapper) {
                    doc.exitEditMode();
                    timeline = stage;
                    timeline.currentLayer = stageLayer; timeline.currentFrame = 0;
                    if (!doc.library.addItemToDocument({x: 0, y: 0}, spec.wrapper)) throw new Error("Could not place tween wrapper");
                    timeline.insertFrames(${TWEEN_FRAME_COUNT - 1}, false, 0);
                    var wrapper = timeline.layers[stageLayer].frames[0].elements[0];
                    wrapper.loop = "loop";
                    wrapper.matrix = {a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0};
                    var lastExposure = timeline.layers[stageLayer].frames[${TWEEN_FRAME_COUNT - 1}];
                    if (wrapper.matrix.tx !== 0 || wrapper.matrix.ty !== 0 || wrapper.firstFrame !== 0 ||
                        wrapper.loop !== "loop" || !lastExposure || lastExposure.startFrame !== 0 || lastExposure.elements.length !== 1) {
                        throw new Error("Unexpected wrapper placement or playback start");
                    }
                }
            }
            if (${fixture.includeShapeMotion}) {
                var shapeLayer = timeline.addNewLayer("smoke_tween_shape", "normal", true);
                timeline.currentLayer = shapeLayer; timeline.currentFrame = 0;
                doc.addNewRectangle({left:40,top:155,right:70,bottom:175},0,false,true);
                timeline.insertBlankKeyframe(10);
                timeline.currentFrame = 10;
                doc.addNewRectangle({left:200,top:150,right:260,bottom:190},0,false,true);
                timeline.layers[shapeLayer].frames[0].tweenType = "shape";
                var sf = timeline.layers[shapeLayer].frames;
                rows.push(["tween","smoke_tween_shape",sf[0].tweenType,sf[0].duration,sf[5].tweenType,sf[5].startFrame,"","",sf[10].tweenType].join("\\t"));

                // A dedicated item keeps the exported Motion curve layer identifiable by its refId.
                if (!hasLibraryItem("tween_motion_curve")) {
                    if (!doc.library.addNewItem("graphic", "tween_motion_curve")) throw new Error("Could not create tween_motion_curve");
                    doc.library.editItem("tween_motion_curve");
                    doc.addNewRectangle({left: 0, top: 0, right: 40, bottom: 20}, 0, false, true);
                    // Read the drawing state back: the toolbar stroke style does not read back as set.
                    var motionBox = doc.getTimeline().layers[0].frames[0].elements[0];
                    var motionRaw = motionBox.contours ? motionBox : motionBox.shape, motionFills = [];
                    for (var motionContour = 0; motionContour < motionRaw.contours.length; motionContour++) {
                        var motionShape = motionRaw.contours[motionContour], motionEdge = motionShape.getHalfEdge(), motionGuard = 0;
                        if (motionShape.interior && motionShape.fill && motionShape.fill.style === "solid") {
                            motionFills.push(String(motionShape.fill.color));
                        }
                        while (motionEdge) {
                            var motionStroke = motionEdge.getEdge().stroke;
                            if (motionStroke && motionStroke.style !== "noStroke") {
                                throw new Error("Motion curve box still has a stroke: " + motionStroke.style);
                            }
                            motionEdge = motionEdge.getNext();
                            if (!motionEdge || String(motionEdge.id) === String(motionShape.getHalfEdge().id) ||
                                motionGuard++ > 128) break;
                        }
                    }
                    if (motionFills.join(",") !== "#000000") {
                        throw new Error("Motion curve box fill readback differs: " + motionFills.join(","));
                    }
                    doc.exitEditMode();
                    timeline = doc.getTimeline();
                }
                var motionLayer = timeline.addNewLayer("smoke_tween_motion", "normal", true);
                timeline.currentLayer = motionLayer; timeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x:60,y:235}, "tween_motion_curve")) throw new Error("Could not place Motion target");
                timeline.insertKeyframe(10);
                timeline.createMotionObject(0,11);
                timeline.currentFrame = 10;
                var mf = timeline.layers[motionLayer].frames;
                // Motion keys are authored through the Motion XML: a property write alone stays static.
                timeline.setSelectedFrames(0,1);
                var motionXml = String(mf[0].getMotionObjectXML());
                var motionUnits = (Number((motionXml.match(/TimeScale="([0-9]+)"/) || [])[1] || 24000) / (doc.frameRate || 24)) * 10;
                /**
                 * Replaces one Motion property with a three-key numeric-ease segment whose middle
                 * key sits at half the span (a multi-key curve, not the old two-key ease).
                 * @param source Motion XML.
                 * @param id Property id.
                 * @param start Start anchor.
                 * @param end End anchor.
                 * @returns Updated XML.
                 */
                function putMotionChannel(source, id, start, end) {
                    var expression = new RegExp('(<Property[^>]*id="' + id + '"[^>]*>)([\\\\s\\\\S]*?)(</Property>)');
                    var match = expression.exec(source);
                    if (!match) throw new Error("Motion property missing: " + id);
                    var delta = end - start;
                    var first = '<Keyframe anchor="0,' + start + '" next="' + (motionUnits * 0.1) + ',' +
                        (start + delta * 0.25) + '" previous="0,' + start + '" roving="0" timevalue="0"/>';
                    var middle = '<Keyframe anchor="0,' + (start + delta * 0.7) + '" next="' + (motionUnits * 0.1) + ',' +
                        (start + delta * 0.9) + '" previous="' + (-motionUnits * 0.1) + ',' +
                        (start + delta * 0.55) + '" roving="0" timevalue="' + (motionUnits * 0.5) + '"/>';
                    var last = '<Keyframe anchor="0,' + end + '" next="0,' + end + '" previous="' +
                        (-motionUnits * 0.1) + ',' + (start + delta * 0.8) + '" roving="0" timevalue="' +
                        motionUnits + '"/>';
                    return source.slice(0, match.index) + match[1] + first + middle + last + match[3] +
                        source.slice(match.index + match[0].length);
                }
                motionXml = putMotionChannel(motionXml, "Motion_X", 0, 100);
                motionXml = putMotionChannel(motionXml, "Motion_Y", 0, 10);
                motionXml = putMotionChannel(motionXml, "Rotation_Z", 0, 20);
                motionXml = putMotionChannel(motionXml, "Scale_X", 100, 120);
                motionXml = putMotionChannel(motionXml, "Scale_Y", 100, 120);
                timeline.setSelectedFrames(0,1);
                mf[0].setMotionObjectXML(motionXml);
                // The terminal keyframe pose drives Animate's render at that frame; match the curve end
                // (the Motion point is the box's (20,10) center) so the still compares the curve.
                // Re-read the frames with the terminal frame displayed: setMotionObjectXML replaces the
                // frame records, and an element write on a non-current frame does not persist.
                timeline.currentFrame = 10;
                var motionTerminal = timeline.layers[motionLayer].frames[10].elements[0];
                var motionStart = timeline.layers[motionLayer].frames[0].elements[0];
                var motionRadians = (20 * Math.PI) / 180, motionScale = 1.2;
                // The Motion point starts at the live element origin plus the box's (20,10) center.
                var motionPoint = {x: Number(motionStart.x) + 20, y: Number(motionStart.y) + 10};
                var motionEnd = {x: motionPoint.x + 100, y: motionPoint.y + 10};
                motionTerminal.rotation = 20;
                motionTerminal.scaleX = motionScale;
                motionTerminal.scaleY = motionScale;
                motionTerminal.x = motionEnd.x - (20 * Math.cos(motionRadians) - 10 * Math.sin(motionRadians)) * motionScale;
                motionTerminal.y = motionEnd.y - (20 * Math.sin(motionRadians) + 10 * Math.cos(motionRadians)) * motionScale;
                timeline.currentFrame = 0;
                rows.push(["tween","smoke_tween_motion",mf[0].tweenType,mf[0].duration,mf[5].tweenType,mf[5].startFrame,"","",mf[10].tweenType].join("\\t"));

                // Supported Motion alpha: a 100 -> 95 fade with non-linear (numeric-ease 50) handles,
                // authored through the Motion XML (the DOM percent does not interpolate) with the
                // span-start color effect that adds the channel. The curve path must be used here.
                var alphaLayer = timeline.addNewLayer("smoke_tween_motion_alpha", "normal", true);
                timeline.currentLayer = alphaLayer; timeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x:60,y:375}, "tween_box")) throw new Error("Could not place alpha Motion target");
                timeline.insertKeyframe(10);
                timeline.createMotionObject(0,11);
                timeline.currentFrame = 0;
                var alphaFrames = timeline.layers[alphaLayer].frames;
                alphaFrames[10].elements[0].x = 260;
                alphaFrames[0].elements[0].colorMode = "alpha";
                alphaFrames[0].elements[0].colorAlphaPercent = 100;
                timeline.setSelectedFrames(0,1);
                var alphaXml = String(alphaFrames[0].getMotionObjectXML());
                var alphaChannel = new RegExp('(<Property[^>]*id="Alpha_Amount"[^>]*>)([\\\\s\\\\S]*?)(</Property>)');
                var alphaMatch = alphaChannel.exec(alphaXml);
                if (!alphaMatch) throw new Error("Alpha_Amount property missing after the color effect");
                var alphaTimeScale = Number((alphaXml.match(/TimeScale="([0-9]+)"/) || [])[1] || 24000);
                var alphaSpan = 10 * (alphaTimeScale / (doc.frameRate || 24));
                // A three-key dip (100 -> 95 -> 100) with non-linear handles: the terminal pose stays
                // at the default 100, so Animate's last still compares the curve rather than a pose.
                alphaXml = alphaXml.slice(0, alphaMatch.index) + alphaMatch[1] +
                    '<Keyframe anchor="0,100" next="' + alphaSpan * 0.1 + ',98.335" previous="0,100" roving="0" timevalue="0"/>' +
                    '<Keyframe anchor="0,95" next="' + alphaSpan * 0.1 + ',96.665" previous="' + -alphaSpan * 0.1 + ',96.665" roving="0" timevalue="' + alphaSpan / 2 + '"/>' +
                    '<Keyframe anchor="0,100" next="0,100" previous="' + -alphaSpan * 0.1 + ',98.335" roving="0" timevalue="' + alphaSpan + '"/>' +
                    alphaMatch[3] + alphaXml.slice(alphaMatch.index + alphaMatch[0].length);
                timeline.setSelectedFrames(0,1);
                alphaFrames[0].setMotionObjectXML(alphaXml);
                alphaFrames = timeline.layers[alphaLayer].frames;
                rows.push(["tween","smoke_tween_motion_alpha",alphaFrames[0].tweenType,alphaFrames[0].duration,alphaFrames[5].tweenType,alphaFrames[5].startFrame,"","",alphaFrames[10].tweenType].join("\\t"));
            }
            timeline.currentFrame = 0;
        } catch (error) { operationError = String(error); }
        finally {
            try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); }
            catch (error) { restoreError = String(error); }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        fl.setActiveWindow(doc);
        return rows.join("\\n");
    })()`;
}
