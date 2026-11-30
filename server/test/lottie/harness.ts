import { createContext, runInContext } from "node:vm";
import { bundle } from "../../src/runtime/jsfl-bundle.js";
import {
    bindNestedItems,
    buildSymbolItem,
    DEFAULT_MOTION_XML,
    defineMotionPose,
    type SymbolFixture,
} from "./symbol-fixture.js";

/**
 * Reads the inner frame a Graphic shows after the given elapsed frames.
 * @param first Authored firstFrame.
 * @param loop Graphic loop mode.
 * @param elapsed Frames since the span start.
 * @param count Symbol frame count.
 * @returns Displayed inner frame.
 */
function displayedInnerFrame(first: number, loop: string, elapsed: number, count: number) {
    if (loop === "play once") {
        return Math.min(first + elapsed, count - 1);
    }
    if (loop === "single frame") {
        return Math.min(first, count - 1);
    }
    return (first + elapsed) % count;
}

/** One Animate tween matrix. */
export type StageMatrix = { a: number; b: number; c: number; d: number; tx: number; ty: number };

type TweenSpanFixture = {
    layer?: number;
    start: number;
    end: number;
    matrices: StageMatrix[];
    startColorMode?: string;
    /** Instance alpha percent on the span start keyframe (used with startColorMode alpha). */
    startColorAlphaPercent?: number;
    /** Optional color effect on the span's end keyframe. */
    endColorMode?: string;
    /** Instance alpha percent on the span end keyframe (used with endColorMode alpha). */
    endColorAlphaPercent?: number;
    /** Per-frame alpha the copy's `convertToKeyframes` writes, start..end inclusive. */
    convertedAlphaPercents?: number[];
    /** Models an unreadable alpha readback after conversion: stale keeps the start value; missing reads NaN. */
    convertAlpha?: "stale" | "missing" | "advanced";
    ease?: number;
    customEase?: boolean;
    motionObject?: boolean;
    /** Motion object XML returned for the span (defaults to a position/rotation/scale-only graph). */
    motionXML?: string;
    /** Whether the Motion XML read throws (keeps the failure visible instead of unsupported). */
    motionXMLFailure?: boolean;
    motionTweenRotate?: string;
    motionTweenRotateTimes?: number;
    libraryItem?: string;
    endLibraryItem?: string;
    symbolType?: string;
};

/**
 * Runs the production JSFL entry against minimal DOM stubs.
 * @param options Contour and timeline fixture settings.
 * @param options.edgeOverrides Per-edge Animate Edge values.
 * @param options.throwAtFrame Optional frame index whose elements getter throws.
 * @param options.fillColor Optional solid fill color.
 * @param options.missingContourFill Whether the interior contour has no fill object.
 * @param options.interiorNoFill Whether to add an interior noFill contour with real half-edges and no stroke.
 * @param options.interiorGradientFill Whether to add an interior gradient-filled contour.
 * @param options.interiorBitmapFill Whether to add an interior bitmap-filled contour.
 * @param options.gradientFill Whether the main contour uses a supported static gradient fill.
 * @param options.gradientFillOverrides Fill properties merged over the supported gradient fixture.
 * @param options.duplicateSolid Whether to duplicate the solid contour.
 * @param options.multipleShapes Whether to add a second overlapping raw shape.
 * @param options.symbols Symbol instance fixtures with local timelines and transforms.
 * @param options.symbols[].frameCount Library item frame count override; `null` models an unreadable readback.
 * @param options.mainScripts Optional scripts on the first two main-timeline keyframes.
 * @param options.parentFrameCount Optional parent timeline length for symbol progression cases.
 * @param options.symbolStartFrame Parent timeline frame where the symbol exposure begins.
 * @param options.sameLayerSymbolShape Whether to combine a raw shape and symbol on one layer.
 * @param options.stageElementReads Counter incremented on every stage frame `elements` read.
 * @param options.stageElementReads.count Number of reads so far.
 * @param options.libraryItemReads Counter incremented on every Library item list read.
 * @param options.libraryItemReads.count Number of reads so far.
 * @param options.shapePoints Optional contour vertices for geometric fixtures.
 * @param options.stageShapeMatrix DOMShape matrix on the stage raw shape; the exporter must keep stage coordinates unchanged (not live-probed).
 * @param options.stageShapeMatrix.a Matrix a.
 * @param options.stageShapeMatrix.b Matrix b.
 * @param options.stageShapeMatrix.c Matrix c.
 * @param options.stageShapeMatrix.d Matrix d.
 * @param options.stageShapeMatrix.tx Matrix tx.
 * @param options.stageShapeMatrix.ty Matrix ty.
 * @param options.contourOpen Whether contour traversal ends rather than closing.
 * @param options.openPaths Optional open contour edge graphs.
 * @param options.reverseOpenWalk Whether to reverse open graph walk order.
 * @param options.noFill Whether the contour has no fill.
 * @param options.tweenFrames Zero-based stage frames whose span is a tween.
 * @param options.elementColorMode Optional color effect on the shape element.
 * @param options.isModified Whether the document has unsaved edits.
 * @param options.noIsModified Whether the document lacks the dirty-state API.
 * @param options.openDocumentError Error raised while opening the disposable copy.
 * @param options.openDocumentThrowsValue Value thrown instead of an Error when opening the copy.
 * @param options.openThrowsCopyWithNameOnly Whether a failed open leaves a name-only copy entry listed.
 * @param options.openThrowsCopyWithActiveOnly Whether a failed open leaves a name-only copy active only.
 * @param options.openThrowsCopyWithListedOnly Whether a failed open leaves a name-only copy listed but not active.
 * @param options.openThrowsWithPreexistingActiveAtCopyPath Whether a pre-existing document reports the copy path and is active.
 * @param options.openReturnsPreexistingDocument Whether opening returns a pre-existing document instead of a copy.
 * @param options.removeThrowsOnce Whether the first copy removal throws while the file still exists.
 * @param options.removeThrowsOnceValue Value thrown by the first copy removal, which leaves the file in place.
 * @param options.removeDeletesThenThrowsOnce Whether the first copy removal deletes the file and then throws.
 * @param options.removeDeletesThenThrowsOnceValue Value thrown by the first copy removal that deletes the file.
 * @param options.removeAlwaysThrows Whether every copy removal throws, leaving the file on disk.
 * @param options.removeReturnsFalse Whether the copy removal returns false and leaves the file on disk.
 * @param options.existsThrowsAfterRemove Whether an existence check after a removal attempt throws.
 * @param options.existsUndefinedAfterRemove Whether an existence check after a removal attempt returns undefined.
 * @param options.existsUndefinedAfterSuccessfulRemove Whether an existence check after a successful removal returns undefined.
 * @param options.documentsThrowAfterOpen Whether `fl.documents` throws once the copy is opened.
 * @param options.documentsInvalidAfterOpen Whether `fl.documents` reads as `{}` once the copy is opened.
 * @param options.documentsInvalidFromStart Whether `fl.documents` reads as `{}` from the start, so the
 *   candidate-path check must refuse before writing.
 * @param options.libraryItemError Which timeline reports `libraryItem` with a throwing getter, so the
 *   export cannot confirm the edit context.
 * @param options.editItemContext Library item the original document initially edits, so its first
 *   `getTimeline` reads that item while the copy opens on the scene.
 * @param options.sceneIndex Original document's active scene index (default 0).
 * @param options.copySceneIndex Copy document's active scene index (defaults to `sceneIndex`).
 * @param options.cleanupError Whether copy cleanup raises an error.
 * @param options.closeError Whether closing the disposable copy throws.
 * @param options.closeDirtiesOriginal Whether closing the disposable copy marks the original as modified.
 * @param options.closeKeepsDocument Whether closing returns without closing the document.
 * @param options.closeReplacesCopyWithUnsavedEntry Whether closing leaves a pathless entry with the copy's name.
 * @param options.closeKeepsActiveWithoutListing Whether closing removes the copy from the list but leaves it active.
 * @param options.closeLeavesPathlessUnnamedEntry Whether closing leaves a pathless, nameless entry listed.
 * @param options.copyNameThrowsAfterClose Whether the copy's name getter throws after it closes.
 * @param options.unrelatedUnsavedDocument Whether an unrelated unsaved document is open.
 * @param options.documentsUnavailableAfterClose Whether the document list is unavailable after a close.
 * @param options.restoreFrameError Whether restoring the original current frame throws.
 * @param options.openDocumentActivateError Whether opening the copy activates it and then throws.
 * @param options.candidateExistsError Whether the candidate-path existence check throws.
 * @param options.saveAsCopyError Whether saveAsCopy writes the file and then throws.
 * @param options.existingDocumentAtCandidate Whether an open document already has the first
 *   candidate path, so the exporter must pick another name without writing there.
 * @param options.existingFileAtCandidate Whether a real FLA already exists on disk at the first candidate path.
 * @param options.candidateExistsUndefined Whether the candidate existence check returns undefined before saving.
 * @param options.existsUndefinedAfterSave Whether the saved copy's existence check returns undefined.
 * @param options.documentsUnavailable Whether Animate cannot list open documents.
 * @param options.snapshotPathGetterError Whether a pre-open document's pathURI getter throws.
 * @param options.snapshotConflictDocument Whether a pre-open document already has the copy path.
 * @param options.documentsUnavailableAfterSave Whether the document list becomes unavailable after
 *   saveAsCopy, so the pre-open snapshot must fail instead of treating it as empty.
 * @param options.documentsEmptyAfterSave Whether the document list reads as empty after saveAsCopy.
 * @param options.foreignActiveAfterExtraction Whether another document becomes active on the last
 *   extracted frame, so the original frame restore must refuse to write.
 * @param options.foreignActiveWhenDecidingCopy Whether another document becomes active when the
 *   oracle checks whether a copy is possible, before the pre-copy original frame restore.
 * @param options.pathURI Document path override.
 * @param options.allowUnsaved Whether a no-path document is permitted.
 * @param options.startFrame First exported frame, 1-based.
 * @param options.endFrame Last exported frame, 1-based.
 * @param options.tweenSpan Tween on a stage symbol layer: frames start..end-1 read the start matrix
 *   until Animate converts them; the copy's convertToKeyframes then yields one matrix per frame, like real Animate.
 * @param options.tweenSpan.start First zero-based span frame.
 * @param options.tweenSpan.layer Zero-based stage layer index (defaults to zero).
 * @param options.tweenSpan.end Zero-based end keyframe.
 * @param options.tweenSpan.matrices Matrix per frame from start to end, inclusive.
 * @param options.tweenSpan.startColorMode Optional color effect on the start keyframe's instance.
 * @param options.tweenSpan.ease Optional numeric Classic ease.
 * @param options.tweenSpan.customEase Whether Animate reports a custom curve.
 * @param options.tweenSpan.motionObject Whether to model a Motion span through the end of its layer.
 * @param options.tweenSpan.motionTweenRotate Animate Classic rotation mode.
 * @param options.tweenSpan.motionTweenRotateTimes Animate Classic rotation turn count.
 * @param options.tweenSpan.libraryItem Library item name for this span's stage element.
 * @param options.tweenSpan.endLibraryItem Library item name for the span's terminal keyframe, when
 *   the fixture swaps the item at the end.
 * @param options.tweenSpan.symbolType Instance behavior (`symbolType`) for this span's stage element.
 * @param options.tweenSpans Several spans over the same stage layers; defaults to `[tweenSpan]`.
 * @param options.stageMatrices Per-frame element matrices for non-span frames on the first
 *   span's `layer` (default 0); the harness applies them to that one stage layer only.
 * @param options.stageColorModes Per-frame color modes for the same layer and frames as
 *   `stageMatrices` (same single-layer assumption).
 * @param options.stageAlphaPercents Per-frame instance alpha percents for the same layer and
 *   frames as `stageColorModes`.
 * @param options.convertedFrameMatrices Per-frame matrix the copy's `convertToKeyframes` writes
 *   instead of the span matrix; models a shared keyframe that reads differently per span.
 * @param options.symbols[].innerSpan Whether all but the last inner frame form one convertible tween.
 * @param options.symbols[].innerSpanStart First inner frame of that tween span (defaults to zero).
 * @param options.symbols[].innerEase Numeric Classic ease for the inner span.
 * @param options.symbols[].innerCustomEase Whether the inner span uses a custom ease.
 * @param options.symbols[].childSymbolTypes Per inner frame instance behavior override, keyed by frame.
 * @param options.symbols[].symbolTypes Per stage frame instance behavior override, keyed by frame.
 * @param options.symbols[].stageStartFrame First zero-based stage exposure frame for this symbol.
 * @param options.symbols[].stageEndFrame Last zero-based stage exposure frame for this symbol.
 * @param options.symbols[].stageLayer Zero-based stage layer shared with other symbols (defaults to one layer per symbol).
 * @param options.symbols[].shapeFrames Frames where that stage slot holds a raw shape instead of the instance.
 * @param options.symbols[].keyframes Frames that start a new keyframe on that symbol's stage layer.
 * @param options.stageMask A stage mask pair: per-frame mask polygons and the masked content variant.
 * @param options.stageMask.points One mask polygon per frame; the last entry is held on later frames.
 * @param options.stageMask.stroke Whether the mask contour carries a solid stroke.
 * @param options.stageMask.secondMaskedLayer Whether a second masked layer sits below the first.
 * @param options.stageMask.thirdMaskedLayer Whether a third masked layer sits below the first.
 * @param options.stageMask.maskedSymbol Library symbol held on the masked layer instead of the rectangle.
 * @param options.stageMask.name Shared name for both layers.
 * @param options.stageMask.tween Whether the mask layer's frames are a tween (outside the supported slice).
 * @param options.stageMask.shapeTween A Shape-tween mask span: its bounds and one contour per span frame.
 * @param options.stageMask.shapeTween.start First zero-based span frame.
 * @param options.stageMask.shapeTween.end Terminal keyframe of the span.
 * @param options.stageMask.shapeTween.points One straight polygon per span frame, start to end inclusive.
 * @param options.stageMask.shapeTweens Several Shape-tween spans on the one mask layer (sorted by start).
 * @param options.stageMask.maskedFrames Per-frame masked-layer overrides: a replacement polygon and/or
 *   element matrix (the last entry is held), for a masked shape that changes or moves.
 * @param options.stageMask.frameCount Frames held by the mask and masked layers (defaults to parentFrameCount).
 * @param options.stageMask.maskFills Extra solid interior contours held on every mask frame.
 * @param options.stageMask.maskHoles Interior no-fill hole contours held on every mask frame.
 * @param options.stageMask.maskFrameSets Per-frame mask contour-set overrides without a tween.
 * @param options.stageMask.shapeTweenSets Shape-tween spans whose per-frame fills/holes keep both counts.
 * @param options.stageMask.unsupportedFillContour Whether the mask also holds an unsupported bitmap-filled contour.
 * @param options.stageMask.secondMaskLayer Whether a second mask pair sits below the first.
 * @param options.stageMask.secondMask Overrides for the second mask layer's contour.
 * @param options.stageMask.secondMask.points Per-frame contours of the second mask (defaults to the first's).
 * @param options.stageMask.secondMask.stroke Whether the second mask contour carries a solid stroke.
 * @param options.stageMask.secondMask.tween Whether the second mask layer's frames are a tween.
 * @param options.stageMask.secondMask.shapeTween A Shape-tween span of the second mask.
 * @param options.stageMask.secondMask.shapeTween.start First zero-based span frame.
 * @param options.stageMask.secondMask.shapeTween.end Terminal keyframe of the span.
 * @param options.stageMask.secondMask.shapeTween.points One straight polygon per span frame.
 * @param options.stageMask.secondMask.shapeTweens Several Shape-tween spans of the second mask.
 * @param options.stageMask.secondMask.maskFills Extra solid contours of the second mask.
 * @param options.stageMask.secondMask.maskHoles Interior no-fill holes of the second mask.
 * @param options.stageMask.secondMask.unsupportedFillContour Whether the second mask holds an unsupported fill.
 * @param options.stageMask.aboveSecondPair Whether a normal layer between the pairs grows after frame 0.
 * @param options.stageMask.maskOnMask Whether an outer mask layer makes the first mask itself masked.
 * @param options.stageMask.maskInFolder Whether the first mask layer reports a folder as its parent.
 * @param options.stageMask.secondMaskedSymbol Library symbol held on the second masked layer instead of the rectangle.
 * @param options.stageMask.aboveLayer Whether a normal layer above the mask grows from one element to two,
 *   optionally followed by a stage symbol layer (`split-symbol`) to force a nested-slot retry.
 * @param options.stageMask.maskedParent Parent layer Animate reports for the masked layer.
 * @param options.stageMask.instance Mask layer content as one Graphic symbol instance instead of a raw shape.
 * @param options.stageMask.instance.symbol Library item name, built from a `symbols` fixture with `onStage: false`.
 * @param options.stageMask.instance.matrix Pose used on every static frame.
 * @param options.stageMask.instance.matrices Per-frame poses without a tween; the last entry is held.
 * @param options.stageMask.instance.span Classic span: frames start..end (inclusive) carry one matrix each.
 * @param options.stageMask.instance.span.start First zero-based span frame.
 * @param options.stageMask.instance.span.end Terminal keyframe of the span.
 * @param options.stageMask.instance.span.matrices One matrix per frame from start to end.
 * @param options.stageMask.instance.motion A Motion span: frames start..end report `motion object`
 *   and expose per-frame x/y poses; the terminal keyframe is part of the span and later frames hold it.
 * @param options.stageMask.instance.motion.start First zero-based span frame.
 * @param options.stageMask.instance.motion.end Terminal keyframe of the span.
 * @param options.stageMask.instance.motion.matrices One pose per frame from start to end.
 * @param options.stageMask.instance.motion.xml Motion object XML for the span (defaults to a
 *   position/rotation/scale-only graph).
 * @param options.stageMask.instance.loop Playback mode; `null` models an unreadable/missing `loop`.
 * @param options.stageMask.instance.firstFrame First inner frame; `null` models a missing `firstFrame`.
 * @param options.stageMask.instance.filters Add one filter entry (a MovieClip mask with filters is outside the slice).
 * @param options.stageMask.instance.visible Visibility write (`false` omits a MovieClip mask).
 * @param options.stageMask.instance.blendMode Blend mode write (a MovieClip mask accepts only `normal`).
 * @param options.stageMask.instance.laterKeyframe A plain keyframe after the span holding another pose.
 * @param options.stageMask.instance.laterKeyframe.frame Zero-based frame that starts the keyframe.
 * @param options.stageMask.instance.laterKeyframe.matrix Pose that keyframe and its holds keep.
 * @param options.stageMask.maskedInstance Masked-layer content as one Graphic symbol instance.
 * @param options.stageMask.maskedInstance.symbol Library item name, built from a `symbols` fixture with `onStage: false`.
 * @param options.stageMask.maskedInstance.matrix Pose used on every static frame.
 * @param options.stageMask.maskedInstance.matrices Per-frame poses without a tween; the last entry is held.
 * @param options.stageMask.maskedInstance.span Classic span: frames start..end (inclusive) carry one matrix each.
 * @param options.stageMask.maskedInstance.span.start First zero-based span frame.
 * @param options.stageMask.maskedInstance.span.end Terminal keyframe of the span.
 * @param options.stageMask.maskedInstance.span.matrices One matrix per frame from start to end.
 * @param options.stageMask.maskedInstance.motion A Motion span shaped like `stageMask.instance.motion`.
 * @param options.stageMask.maskedInstance.motion.start First zero-based span frame.
 * @param options.stageMask.maskedInstance.motion.end Terminal keyframe of the span.
 * @param options.stageMask.maskedInstance.motion.matrices One pose per frame from start to end.
 * @param options.stageMask.maskedInstance.motion.xml Motion object XML for the span.
 * @param options.stageMask.maskedInstance.loop Playback mode; `null` models an unreadable/missing `loop`.
 * @param options.stageMask.maskedInstance.firstFrame First inner frame; `null` models a missing `firstFrame`.
 * @param options.stageMask.maskedInstance.alpha Instance alpha percent; a content alpha below 100 is rejected.
 * @param options.stageMask.maskedInstance.laterKeyframe A plain keyframe after the span holding another pose.
 * @param options.stageMask.maskedInstance.laterKeyframe.frame Zero-based frame that starts the keyframe.
 * @param options.stageMask.maskedInstance.laterKeyframe.matrix Pose that keyframe and its holds keep.
 * @param options.stageMask.maskedTween Tween type on the masked layer's authored frames (raw-shape content).
 * @param options.convertFails How the copy's convertToKeyframes fails.
 * @param options.copyDir Platform path the tool passes for the disposable copy.
 * @param options.docClass AS3 document class.
 * @param options.as3SourcePath AS3 source path.
 * @param options.documentType Animate document type (`htmlcanvas` for Canvas; absent reads as AS3).
 * @param options.bakedFirstFrames Override for the converted keyframes' Graphic firstFrame values; the
 *   default is the inner frame Animate was showing at that frame.
 * @returns Raw JSFL result, runtime context, or thrown error.
 */
export async function runExportLottieJsfl(options: {
    edgeOverrides?: {
        isLine?: number;
        stroke?: unknown;
        control?: [number, number];
        controlStart?: [number, number];
        controlEnd?: [number, number];
        controlFailure?: "throw" | "non-finite";
    }[];
    throwAtFrame?: number;
    fillColor?: string;
    missingContourFill?: boolean;
    interiorNoFill?: boolean;
    interiorGradientFill?: boolean;
    interiorBitmapFill?: boolean;
    gradientFill?: boolean;
    /** Overrides merged into the supported gradient fixture (for unsupported-variant tests). */
    gradientFillOverrides?: Record<string, unknown>;
    duplicateSolid?: boolean;
    multipleShapes?: boolean;
    mainScripts?: Record<number, string>;
    parentFrameCount?: number;
    symbolStartFrame?: number;
    sameLayerSymbolShape?: boolean;
    /** Counts reads of every stage frame's `elements`, to bound per-frame JSFL work. */
    stageElementReads?: { count: number };
    /** Counts reads of the Library item list, to bound per-frame name scans. */
    libraryItemReads?: { count: number };
    /** A stage mask pair: per-frame mask polygons, with the masked layer holding the fixture rectangle or a symbol. */
    stageMask?: {
        points: [number, number][][];
        /** Give the mask shape a stroke, which the mask slice omits. */
        stroke?: boolean;
        /** Add a second masked layer under the first mask (one mask over several masked layers). */
        secondMaskedLayer?: boolean;
        /** Add a third masked layer under the first mask (one mask over three masked layers). */
        thirdMaskedLayer?: boolean;
        /** Hold this Library symbol on the masked layer instead of the rectangle. */
        maskedSymbol?: string;
        /** Hold this Library symbol on the second masked layer, so only that pair is unsupported. */
        secondMaskedSymbol?: string;
        /** The masked layer holds one Graphic symbol instance instead of the raw shape. */
        maskedInstance?: {
            /** Library item name, built from a `symbols` fixture with `onStage: false`. */
            symbol: string;
            /** Pose used on every static frame. */
            matrix?: StageMatrix;
            /** Per-frame poses without a tween; the last entry is held. */
            matrices?: StageMatrix[];
            /** Classic span with one matrix per frame from start to end (inclusive). */
            span?: { start: number; end: number; matrices: StageMatrix[] };
            /** Motion span: frames start..end report `motion object` with per-frame poses. */
            motion?: { start: number; end: number; matrices: StageMatrix[]; xml?: string };
            /** Playback mode; `null` models an unreadable/missing `loop`. */
            loop?: string | null;
            /** First inner frame; `null` models a missing `firstFrame`. */
            firstFrame?: number | null;
            /** Instance alpha percent; the mask slice rejects a content alpha below 100. */
            alpha?: number;
            /**
             * A plain (non-tween) keyframe after the span that holds another pose: models a
             * frame-by-frame content change the mask slice must reject instead of exporting.
             */
            laterKeyframe?: { frame: number; matrix: StageMatrix };
        };
        /**
         * Tween type on the masked layer's raw-shape frames: `shape` models a Shape-tweened
         * content and `motion` a Classic tween on a raw shape, both outside the supported slice.
         */
        maskedTween?: "shape" | "motion";
        /** Give both layers this name, to prove the association uses layer indexes. */
        name?: string;
        /** Tween the mask layer, which the mask slice omits (only a Shape span is supported). */
        tween?: boolean;
        /**
         * A Shape-tween mask span: per-frame contours from `start` to `end` (both inclusive). The
         * copy's `convertToKeyframes` yields each frame's own contour, like the live probe
         * verification-runs/mask-shape-tween-probe-20261129T073420Z.
         */
        shapeTween?: { start: number; end: number; points: [number, number][][] };
        /** Several Shape-tween spans on one mask layer (for two spans in one slot). */
        shapeTweens?: { start: number; end: number; points: [number, number][][] }[];
        /** Per-frame masked-layer shape/matrix overrides; the last entry is held on later frames. */
        maskedFrames?: { points?: [number, number][]; matrix?: StageMatrix }[];
        /** Extra solid interior contours held on every mask frame (additive mask entries). */
        maskFills?: [number, number][][];
        /** Interior no-fill contours held on every mask frame (subtractive mask entries). */
        maskHoles?: [number, number][][];
        /**
         * Per-frame mask contour-set overrides without a tween (the last entry is held), for a
         * contour that changes on an ordinary keyframe. `fills` replaces the primary + extra fills.
         */
        maskFrameSets?: { fills?: [number, number][][]; holes?: [number, number][][] }[];
        /**
         * Shape-tween spans carrying a full contour set per frame: the add/hole counts must stay
         * constant, while each contour's vertices may change (the copy conversion writes them).
         */
        shapeTweenSets?: {
            start: number;
            end: number;
            frames: { fills: [number, number][][]; holes: [number, number][][] }[];
        }[];
        /** Add an unsupported bitmap-filled contour beside the mask's solid contour. */
        unsupportedFillContour?: boolean;
        /** Frames held by the mask/masked layers; defaults to parentFrameCount. */
        frameCount?: number;
        /** Add a second, independent mask pair below the first one. */
        secondMaskLayer?: boolean;
        /**
         * Overrides for the second mask layer's contour. Defaults: the first mask's points, no
         * stroke, no tween and no instance, so the second pair is an ordinary static mask.
         */
        secondMask?: {
            points?: [number, number][][];
            stroke?: boolean;
            tween?: boolean;
            shapeTween?: { start: number; end: number; points: [number, number][][] };
            shapeTweens?: { start: number; end: number; points: [number, number][][] }[];
            maskFills?: [number, number][][];
            maskHoles?: [number, number][][];
            unsupportedFillContour?: boolean;
        };
        /**
         * Put a normal layer between the two pairs whose element count grows after frame 0, so only
         * the second pair's sibling slot moves (per-pair `mask-slot` retry).
         */
        aboveSecondPair?: "split";
        /**
         * Model a stage mask-on-mask: an outer mask layer above the first mask, which reports it as
         * its parent. The mask slice must reject both (VM model; unverified in real Animate).
         */
        maskOnMask?: boolean;
        /** Put the first mask layer in a layer folder (a parent whose layerType is `folder`). */
        maskInFolder?: boolean;
        /** Put a normal raw-shape layer above the mask whose element count grows from one to two. */
        aboveLayer?: "split" | "split-symbol" | "symbol";
        /** Parent of the masked layer: its mask layer (default, like Animate), an unrelated layer, or none. */
        maskedParent?: "mask" | "other" | "none" | "unset";
        /**
         * Mask layer content: one Graphic symbol instance instead of the raw shape. A Classic span is
         * converted on the copy like a Shape span, so each frame reads its own instance matrix.
         */
        instance?: {
            /** Library item name, built from a `symbols` fixture with `onStage: false`. */
            symbol: string;
            /** Pose used on every static frame. */
            matrix?: StageMatrix;
            /** Per-frame poses without a tween; the last entry is held. */
            matrices?: StageMatrix[];
            /** Classic span with one matrix per frame from start to end (inclusive). */
            span?: { start: number; end: number; matrices: StageMatrix[] };
            /** Motion span: frames start..end report `motion object` with per-frame poses. */
            motion?: { start: number; end: number; matrices: StageMatrix[]; xml?: string };
            /** Playback mode; `null` models an unreadable/missing `loop`. */
            loop?: string | null;
            /** First inner frame; `null` models a missing `firstFrame`. */
            firstFrame?: number | null;
            /** Add one filter entry (a MovieClip mask with filters is outside the slice). */
            filters?: boolean;
            /** Visibility write (`false` omits a MovieClip mask). */
            visible?: boolean;
            /** Blend mode write (a MovieClip mask accepts only `normal`). */
            blendMode?: string;
            /** A plain (non-tween) keyframe after the span holding another pose. */
            laterKeyframe?: { frame: number; matrix: StageMatrix };
        };
    };
    shapePoints?: [number, number][];
    /** DOMShape matrix on the stage raw-shape element (stage coordinates must stay unchanged). */
    stageShapeMatrix?: { a: number; b: number; c: number; d: number; tx: number; ty: number };
    contourOpen?: boolean;
    openPaths?: {
        from: [number, number];
        to: [number, number];
        control?: [number, number];
        controlStart?: [number, number];
        controlEnd?: [number, number];
    }[][];
    reverseOpenWalk?: boolean;
    noFill?: boolean;
    tweenFrames?: number[];
    elementColorMode?: string;
    isModified?: boolean;
    noIsModified?: boolean;
    openDocumentError?: string;
    /** Value thrown instead of an Error when opening the copy, to model a falsy throw. */
    openDocumentThrowsValue?: unknown;
    /** Whether a failed open leaves a name-only copy entry in the document list. */
    openThrowsCopyWithNameOnly?: boolean;
    /** Whether a failed open leaves a name-only copy as the active document only. */
    openThrowsCopyWithActiveOnly?: boolean;
    /** Whether a failed open leaves a name-only copy entry listed but not active. */
    openThrowsCopyWithListedOnly?: boolean;
    /** Whether a pre-existing document reports the copy path and becomes active before the open throws. */
    openThrowsWithPreexistingActiveAtCopyPath?: boolean;
    /** Whether opening returns a document that was already open before the copy. */
    openReturnsPreexistingDocument?: boolean;
    /** Whether the first copy removal throws while the file still exists. */
    removeThrowsOnce?: boolean;
    /** Value thrown by the first copy removal, which is followed by a successful retry. */
    removeThrowsOnceValue?: unknown;
    /** Whether the first copy removal deletes the file and then throws. */
    removeDeletesThenThrowsOnce?: boolean;
    /** Value thrown by a first copy removal that deletes the file. */
    removeDeletesThenThrowsOnceValue?: unknown;
    /** Whether every copy removal throws, so the file stays on disk. */
    removeAlwaysThrows?: boolean;
    /** Whether the copy removal returns false without deleting the file. */
    removeReturnsFalse?: boolean;
    /** Whether an existence check after a removal attempt throws. */
    existsThrowsAfterRemove?: boolean;
    /** Whether an existence check after a removal attempt returns undefined instead of a boolean. */
    existsUndefinedAfterRemove?: boolean;
    /** Whether an existence check after a successful removal returns undefined instead of a boolean. */
    existsUndefinedAfterSuccessfulRemove?: boolean;
    documentsThrowAfterOpen?: boolean;
    documentsInvalidAfterOpen?: boolean;
    documentsInvalidFromStart?: boolean;
    libraryItemError?: "original" | "copy" | "both";
    editItemContext?: string;
    sceneIndex?: number;
    copySceneIndex?: number;
    cleanupError?: boolean;
    closeError?: boolean;
    /** Marks the original modified when the copy closes, to model export changing the source. */
    closeDirtiesOriginal?: boolean;
    /** Whether closing the copy returns without closing the document. */
    closeKeepsDocument?: boolean;
    /** Whether closing replaces the copy with a pathless list entry carrying the copy's name. */
    closeReplacesCopyWithUnsavedEntry?: boolean;
    /** Whether closing removes the copy from the list but leaves it active. */
    closeKeepsActiveWithoutListing?: boolean;
    /** Whether closing leaves a pathless, nameless entry in the document list. */
    closeLeavesPathlessUnnamedEntry?: boolean;
    /** Whether the copy's name getter throws after it closes. */
    copyNameThrowsAfterClose?: boolean;
    /** Whether an unrelated unsaved document is open for the whole run. */
    unrelatedUnsavedDocument?: boolean;
    /** Whether the document list is unavailable after a close attempt. */
    documentsUnavailableAfterClose?: boolean;
    restoreFrameError?: boolean;
    openDocumentActivateError?: boolean;
    candidateExistsError?: boolean;
    saveAsCopyError?: boolean;
    existingDocumentAtCandidate?: boolean;
    /** Whether a real FLA already exists on disk at the first candidate path. */
    existingFileAtCandidate?: boolean;
    /** Whether the candidate existence check returns undefined before the copy is saved. */
    candidateExistsUndefined?: boolean;
    /** Whether the saved copy's existence check returns undefined. */
    existsUndefinedAfterSave?: boolean;
    documentsUnavailable?: boolean;
    snapshotPathGetterError?: boolean;
    snapshotConflictDocument?: boolean;
    documentsUnavailableAfterSave?: boolean;
    documentsEmptyAfterSave?: boolean;
    foreignActiveAfterExtraction?: boolean;
    foreignActiveWhenDecidingCopy?: boolean;
    pathURI?: string;
    allowUnsaved?: boolean;
    startFrame?: number;
    endFrame?: number;
    tweenSpan?: TweenSpanFixture;
    tweenSpans?: TweenSpanFixture[];
    stageMatrices?: Record<string, StageMatrix>;
    stageColorModes?: Record<string, string>;
    stageAlphaPercents?: Record<string, number>;
    convertedFrameMatrices?: Record<string, StageMatrix>;
    convertFails?: "throw" | "noop";
    copyDir?: string;
    docClass?: string;
    as3SourcePath?: string;
    documentType?: string;
    bakedFirstFrames?: number[];
    symbols?: SymbolFixture[];
}) {
    const source = bundle("lottie/export-lottie");
    // [layer index (-1 for a symbol timeline), from, to] for every convertToKeyframes call.
    const convertCalls: number[][] = [];
    const points =
        options.shapePoints ??
        ([
            [10, 20],
            [70, 20],
            [70, 80],
            [10, 80],
        ] as [number, number][]);
    const halfEdges = points.map((point, index) => ({
        id: index + 1,
        getVertex: () => ({ x: point[0], y: point[1] }),
        getNext: () => halfEdges[(index + 1) % halfEdges.length],
        getEdge: () => {
            const edgeOverride = options.edgeOverrides?.[index];
            const previous = points[(index + points.length - 1) % points.length];
            /**
             * Produces a stable undirected fixture ID for both half-edges.
             * @param value Endpoint coordinates.
             * @returns Coordinate key.
             */
            const endpointKey = (value: [number, number]) => `${value[0]},${value[1]}`;
            const currentKey = endpointKey(point);
            const previousKey = endpointKey(previous);
            const curveOverride = options.edgeOverrides?.some((entry) => entry.isLine === 0);
            return {
                id: currentKey < previousKey ? `${currentKey}|${previousKey}` : `${previousKey}|${currentKey}`,
                isLine: edgeOverride?.isLine ?? (curveOverride ? 0 : 1),
                stroke: null,
                ...edgeOverride,
                getControl: (point: number) => {
                    if (point === 1 && edgeOverride?.controlFailure === "throw") {
                        throw new Error("fixture control read failed");
                    }
                    if (point === 1 && edgeOverride?.controlFailure === "non-finite") {
                        return { x: Number.NaN, y: Number.NaN };
                    }
                    if (point === 0) {
                        return {
                            x: edgeOverride?.controlStart?.[0] ?? points[index][0],
                            y: edgeOverride?.controlStart?.[1] ?? points[index][1],
                        };
                    }
                    if (point === 1) {
                        return {
                            x:
                                edgeOverride?.control?.[0] ??
                                options.edgeOverrides?.find((entry) => entry.control)?.control?.[0] ??
                                points[index][0],
                            y:
                                edgeOverride?.control?.[1] ??
                                options.edgeOverrides?.find((entry) => entry.control)?.control?.[1] ??
                                points[index][1],
                        };
                    }
                    return {
                        x: edgeOverride?.controlEnd?.[0] ?? previous[0],
                        y: edgeOverride?.controlEnd?.[1] ?? previous[1],
                    };
                },
            };
        },
    }));
    // A hole/noFill region is a real contour with half-edges but no stroke, like Animate's readback.
    type StageHalfEdge = (typeof halfEdges)[number];
    const noFillHalfEdges: StageHalfEdge[] = halfEdges.map((edge, index) => ({
        id: halfEdges.length + index + 1,
        getVertex: () => edge.getVertex(),
        getNext: () => noFillHalfEdges[(index + 1) % noFillHalfEdges.length],
        getEdge: () => {
            const info = edge.getEdge();
            return { id: info.id, isLine: info.isLine, stroke: null, getControl: info.getControl };
        },
    }));
    const openContours = options.openPaths?.map((path, pathIndex) => {
        const segments = options.reverseOpenWalk ? [...path].reverse() : path;
        const directed = [
            ...segments.map((segment, index) => ({ segment, reverse: false, index })),
            ...segments.map((segment, index) => ({ segment, reverse: true, index })).reverse(),
        ];
        const contourEdges = directed.map(({ segment, reverse, index }, edgeIndex) => ({
            id: `${pathIndex}-${edgeIndex}`,
            getVertex: () => {
                const point = reverse ? segment.from : segment.to;
                return { x: point[0], y: point[1] };
            },
            getNext: () => contourEdges[(edgeIndex + 1) % contourEdges.length],
            getEdge: () => {
                const edgeOverride = options.edgeOverrides?.[index] ?? {};
                const controlStart = segment.controlStart ?? segment.from;
                const controlEnd = segment.controlEnd ?? segment.to;
                const start = reverse ? controlEnd : controlStart;
                const end = reverse ? controlStart : controlEnd;
                return {
                    id: `${pathIndex}-${index}`,
                    isLine: segment.control ? 0 : 1,
                    stroke: null,
                    ...edgeOverride,
                    getControl: (controlIndex: number) => {
                        let value = end;
                        if (controlIndex === 0) {
                            value = start;
                        } else if (controlIndex === 1) {
                            value = segment.control ?? start;
                        }
                        return { x: value[0], y: value[1] };
                    },
                };
            },
        }));
        return {
            interior: false,
            orientation: 0,
            fill: { style: "noFill" },
            getHalfEdge: () => contourEdges[0],
        };
    });
    let contourFill: Record<string, unknown> & { style: string } = {
        style: "solid",
        color: options.fillColor ?? "#123456",
    };
    if (options.noFill) {
        contourFill = { style: "noFill" };
    } else if (options.gradientFill) {
        // A supported linear gradient readback (probe-gradient-lottie-transform-20261125T113203Z-38765):
        // opacity stops ride as #RRGGBBAA strings, positions are 0-255, and the matrix is sRGB-free.
        contourFill = {
            style: "linearGradient",
            linearRGB: false,
            overflow: "Extend",
            focalPoint: 0,
            colorArray: ["#FF0000FF", "#0000FF"],
            posArray: [0, 255],
            matrix: { a: 0.1220703125, b: 0, c: 0, d: 0.0610198974609375, tx: 120, ty: 70 },
            ...options.gradientFillOverrides,
        };
    }
    const solidContour = {
        interior: !options.contourOpen,
        orientation: options.contourOpen ? 0 : 1,
        fill: options.missingContourFill ? undefined : contourFill,
        getHalfEdge: () => halfEdges[0],
    };
    let contours = [
        { interior: false, fill: { style: "noFill" } },
        ...(options.interiorNoFill
            ? [
                  {
                      interior: true,
                      orientation: -1,
                      fill: { style: "noFill" },
                      getHalfEdge: () => noFillHalfEdges[0],
                  },
              ]
            : []),
        ...(options.interiorGradientFill
            ? [{ interior: true, fill: { style: "linearGradient", color: "#00000000" } }]
            : []),
        ...(options.interiorBitmapFill ? [{ interior: true, fill: { style: "bitmapFill", color: "#00000000" } }] : []),
        solidContour,
        ...(options.duplicateSolid ? [solidContour] : []),
    ];
    if (options.contourOpen) {
        contours = [solidContour];
    }
    if (options.openPaths) {
        contours = openContours ?? [];
    }
    const shape = {
        elementType: "shape",
        ...(options.stageShapeMatrix ? { matrix: options.stageShapeMatrix } : {}),
        contours,
    };
    const secondShape = {
        ...shape,
        contours: shape.contours.map((contour) =>
            contour === solidContour ? { ...solidContour, fill: { style: "solid", color: "#abcdef" } } : contour,
        ),
    };
    const elements = options.multipleShapes ? [shape, secondShape] : [shape];
    const frames = Array.from({ length: options.parentFrameCount ?? 2 }, (_, frameIndex) => ({
        elements: options.elementColorMode ? [{ ...elements[0], colorMode: options.elementColorMode }] : elements,
        startFrame: frameIndex,
        actionScript: options.mainScripts?.[frameIndex] ?? "",
        tweenType: options.tweenFrames?.includes(frameIndex) ? "motion" : "none",
    }));
    if (options.throwAtFrame !== undefined) {
        Object.defineProperty(frames, options.throwAtFrame, {
            get() {
                throw new Error("fixture frame access failed");
            },
        });
    }
    let currentFrame = 7;
    // Motion poses are read live from whichever timeline is active; keep it separate from the
    // original playhead so a copy can move without touching the original.
    let poseFrame = currentFrame;
    const symbolSpecs = options.symbols ?? [];
    const symbolTimelines = new Map(
        symbolSpecs.map(
            (symbol) =>
                [
                    symbol.name,
                    buildSymbolItem(
                        symbol,
                        () => {
                            originalDirty = true;
                        },
                        { points, solidContour, convertCalls },
                    ),
                ] as const,
        ),
    );
    bindNestedItems(symbolTimelines);
    // Each opened copy builds its own Library timelines; empty until a copy is made.
    let copySymbolTimelines = new Map<string, ReturnType<typeof buildSymbolItem>>();
    // Stage timeline of the last opened copy, for binding assertions.
    let copyStageTimeline: { layers: { frames: { elements?: unknown[] }[] }[] } | null = null;
    /**
     * Tells whether every placed stage instance points at the supplied document's Library items.
     * @param layers Stage layers to check.
     * @param items Library items of the same document.
     * @returns True when every placed instance is bound to its own document's item.
     */
    function stageItemsBoundTo<Item>(
        layers: readonly { frames: readonly { elements?: readonly unknown[] }[] }[],
        items: Map<string, Item>,
    ): boolean {
        for (const layer of layers) {
            for (const frame of layer.frames) {
                for (const element of frame.elements ?? []) {
                    const item = (element as { libraryItem?: { name?: string } }).libraryItem;
                    if (!item?.name) {
                        continue;
                    }
                    if (!Object.is(item, items.get(String(item.name)))) {
                        return false;
                    }
                }
            }
        }
        return true;
    }

    let editingSymbolName: string | null = null;
    let copyEditingSymbolName: string | null = null;
    let editItemContextActive = Boolean(options.editItemContext);
    /** Reads the timeline of the Library item last entered.
     * @returns The entered item's timeline, or undefined outside edit mode.
     */
    const editedTimeline = () =>
        editingSymbolName === null ? undefined : symbolTimelines.get(editingSymbolName)?.timeline;
    /** Reads the original document's timeline: an entered Library item, else the fixture's initial
     * context, else the scene.
     * @returns Timeline the original document currently shows.
     */
    const originalGetTimeline = () =>
        editedTimeline() ??
        (editItemContextActive && options.editItemContext
            ? symbolTimelines.get(options.editItemContext)?.timeline
            : undefined) ??
        timeline;
    const stageSymbols = (options.symbols ?? []).filter((symbol) => symbol.onStage !== false);
    const symbolInstances = stageSymbols.map((symbol) => ({
        elementType: "instance",
        instanceType: "symbol",
        symbolType: symbol.symbolType,
        libraryItem: symbolTimelines.get(symbol.name),
        matrix: symbol.matrix === undefined ? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } : symbol.matrix,
        firstFrame: symbol.firstFrame ?? 0,
        loop: symbol.loop ?? "loop",
        colorMode: symbol.colorMode,
        colorAlphaPercent: symbol.colorAlphaPercent,
    }));
    const symbolFrameCount =
        options.parentFrameCount ??
        Math.max(
            2,
            ...stageSymbols.map((symbol) => Math.max(symbol.contents?.length ?? 1, (symbol.stageEndFrame ?? 0) + 1)),
        );
    let layers: {
        name: string;
        layerType: string;
        parentLayer?: object | null;
        shapeSpans?: { start: number; end: number; points: [number, number][][] }[];
        shapeSets?: {
            start: number;
            end: number;
            frames: { fills: [number, number][][]; holes: [number, number][][] }[];
        }[];
        maskClassicSpan?: { start: number; end: number; matrices: StageMatrix[] };
        maskedClassicSpan?: { start: number; end: number; matrices: StageMatrix[] };
        frames: {
            startFrame?: number;
            duration?: number;
            tweenType?: string;
            tweenEasing?: number;
            hasCustomEase?: boolean;
            motionTweenRotate?: string;
            motionTweenRotateTimes?: number;
            elements: object[];
        }[];
    }[];
    /**
     * Builds a straight-edged contour for a stage mask fixture.
     * @param vertices Polygon vertices.
     * @param stroked Whether every edge carries a solid stroke (outside the mask slice).
     * @param fillStyle Interior fill style (`solid` for a fill, `noFill` for a mask hole).
     * @returns Animate contour record the extraction reads.
     */
    const stageMaskContour = (vertices: [number, number][], stroked: boolean, fillStyle = "solid") => {
        const edges = vertices.map((vertex, index) => ({
            id: index + 1,
            getVertex: () => ({ x: vertex[0], y: vertex[1] }),
            getNext: () => edges[(index + 1) % edges.length],
            getEdge: () => ({
                id: index + 1,
                isLine: 1,
                stroke: stroked
                    ? {
                          style: "solid",
                          color: "#000000",
                          alpha: 255,
                          thickness: 1,
                          capType: "none",
                          joinType: "miter",
                          miterLimit: 3,
                      }
                    : null,
                getControl: () => ({ x: vertex[0], y: vertex[1] }),
            }),
        }));
        return {
            interior: true,
            orientation: 1,
            fill: { style: fillStyle, color: "#000000" },
            getHalfEdge: () => edges[0],
        };
    };
    if (options.stageMask) {
        const maskOption = options.stageMask;
        const maskFrameCount = maskOption.frameCount ?? options.parentFrameCount ?? 2;
        /**
         * Reads the Shape-tween spans one mask layer authors, sorted by start.
         * @param shapeTween One span option, if set.
         * @param shapeTweens Several span options, if set.
         * @returns Sorted spans.
         */
        const spansOf = (
            shapeTween: { start: number; end: number; points: [number, number][][] } | undefined,
            shapeTweens: { start: number; end: number; points: [number, number][][] }[] | undefined,
        ) => {
            const spans = [...(shapeTween ? [shapeTween] : []), ...(shapeTweens ?? [])].sort(
                (left, right) => left.start - right.start,
            );
            const spanError = "stageMask Shape-tween span needs one contour per span frame";
            for (const span of spans) {
                const expected = span.end - span.start + 1;
                if (span.points.length !== expected) {
                    throw new Error(spanError);
                }
            }
            return spans;
        };
        /**
         * Validates the multi-contour Shape spans one mask layer authors.
         * @param shapeSets Span options, if set.
         * @returns Sorted spans.
         */
        const shapeSetsOf = (shapeSets: NonNullable<typeof maskOption.shapeTweenSets> | undefined) => {
            const spans = [...(shapeSets ?? [])].sort((left, right) => left.start - right.start);
            for (const span of spans) {
                if (span.frames.length !== span.end - span.start + 1) {
                    throw new Error("stageMask shapeTweenSets span needs one contour set per span frame");
                }
            }
            return spans;
        };
        /**
         * Converts single-contour Shape spans to the per-frame contour-set form.
         * @param spans Validated single-contour spans.
         * @param fills Extra solid contours held on every mask frame.
         * @param holes Interior no-fill holes held on every mask frame.
         * @returns The same spans with one contour set per frame.
         */
        const pointSetsOf = (
            spans: { start: number; end: number; points: [number, number][][] }[],
            fills: [number, number][][],
            holes: [number, number][][],
        ) =>
            spans.map((span) => ({
                start: span.start,
                end: span.end,
                frames: span.points.map((points) => ({ fills: [points, ...fills], holes })),
            }));
        const firstMaskFills = maskOption.maskFills ?? [];
        const firstMaskHoles = maskOption.maskHoles ?? [];
        const firstMaskSpans = spansOf(maskOption.shapeTween, maskOption.shapeTweens);
        const secondMaskFills = maskOption.secondMask?.maskFills ?? [];
        const secondMaskHoles = maskOption.secondMask?.maskHoles ?? [];
        const secondMaskSpans = spansOf(maskOption.secondMask?.shapeTween, maskOption.secondMask?.shapeTweens);
        const firstMaskSpec = {
            points: maskOption.points,
            stroke: maskOption.stroke,
            tween: maskOption.tween,
            fills: firstMaskFills,
            holes: firstMaskHoles,
            frameSets: maskOption.maskFrameSets ?? [],
            shapeSpans: firstMaskSpans,
            pointSets: pointSetsOf(firstMaskSpans, firstMaskFills, firstMaskHoles),
            shapeSets: shapeSetsOf(maskOption.shapeTweenSets),
            unsupportedFillContour: maskOption.unsupportedFillContour,
            instance: maskOption.instance,
        };
        const secondMaskSpec = {
            points: maskOption.secondMask?.points ?? maskOption.points,
            stroke: maskOption.secondMask?.stroke,
            tween: maskOption.secondMask?.tween,
            fills: secondMaskFills,
            holes: secondMaskHoles,
            frameSets: [],
            shapeSpans: secondMaskSpans,
            pointSets: pointSetsOf(secondMaskSpans, secondMaskFills, secondMaskHoles),
            shapeSets: [],
            unsupportedFillContour: maskOption.secondMask?.unsupportedFillContour,
            instance: undefined,
        };
        const maskSpecs = maskOption.secondMaskLayer ? [firstMaskSpec, secondMaskSpec] : [firstMaskSpec];
        const maskInstance = maskOption.instance;
        const maskInstanceSpec = maskInstance
            ? (options.symbols ?? []).find((symbol) => symbol.name === maskInstance.symbol)
            : undefined;
        const maskInstanceItem = maskInstanceSpec ? symbolTimelines.get(maskInstanceSpec.name) : undefined;
        if (maskInstance && !maskInstanceItem) {
            throw new Error(`Unknown stage mask instance symbol ${maskInstance.symbol}`);
        }
        if (
            maskInstance?.span &&
            maskInstance.span.matrices.length !== maskInstance.span.end - maskInstance.span.start + 1
        ) {
            throw new Error("stageMask instance span needs one matrix per span frame");
        }
        /**
         * Builds one layer frame for a Classic-tweened Graphic instance, shared by the mask layer
         * and the masked layer's moving content.
         * Before conversion Animate keeps the start pose on every in-span frame; the terminal keyframe
         * reads the end pose (probe verification-runs/mask-instance-probe-20261129T090101Z-props).
         * @param frameIndex Zero-based frame.
         * @param instance Fixture instance option, or undefined for a raw-shape frame.
         * @param item Library item for the option's symbol.
         * @param symbolType Instance behavior written on the element, or undefined for the item type.
         * @param frameCount Layer frame count, so a Motion terminal record covers the frames it holds.
         * @returns Frame record holding the instance element.
         */
        const instanceSpanFrame = (
            frameIndex: number,
            instance:
                | {
                      symbol: string;
                      matrix?: StageMatrix;
                      matrices?: StageMatrix[];
                      span?: { start: number; end: number; matrices: StageMatrix[] };
                      motion?: { start: number; end: number; matrices: StageMatrix[]; xml?: string };
                      loop?: string | null;
                      firstFrame?: number | null;
                      alpha?: number;
                      filters?: boolean;
                      visible?: boolean;
                      blendMode?: string;
                  }
                | undefined,
            item: typeof maskInstanceItem,
            symbolType: string | undefined,
            frameCount: number,
        ) => {
            const motion = instance?.motion;
            if (motion) {
                // A Motion span keeps the element matrix at its start pose and interpolates only
                // through live x/y reads; the terminal keyframe is part of the span and later
                // frames hold it (probe verification-runs/mask-tween-probe-rerun7-20261130T034003Z).
                /** Reads one frame's span matrix, clamped to the span.
                 * @param index Frame offset from the span start.
                 * @returns Pose at that offset.
                 */
                const poseAt = (index: number) =>
                    motion.matrices[Math.max(0, Math.min(motion.matrices.length - 1, index))];
                const lead = frameIndex < motion.start;
                const element: Record<string, unknown> = {
                    elementType: "instance",
                    instanceType: "symbol",
                    symbolType,
                    libraryItem: item,
                    matrix: poseAt(0),
                    ...(instance?.firstFrame === null ? {} : { firstFrame: instance?.firstFrame ?? 0 }),
                    ...(instance?.loop === null ? {} : { loop: instance?.loop ?? "loop" }),
                };
                defineMotionPose(element, () => poseAt(poseFrame - motion.start));
                let startFrame = motion.start,
                    duration = motion.end - motion.start;
                if (lead) {
                    startFrame = 0;
                    duration = 1;
                } else if (frameIndex >= motion.end) {
                    // Animate's terminal keyframe record covers the frames it holds, and every held
                    // frame shares that startFrame and duration.
                    startFrame = motion.end;
                    duration = frameCount - motion.end;
                }
                return {
                    elements: [element],
                    startFrame,
                    duration,
                    tweenType: lead ? "none" : "motion object",
                    // Animate reads the Motion XML from the span's frame record.
                    getMotionObjectXML: () => motion.xml ?? DEFAULT_MOTION_XML,
                };
            }
            const span = instance?.span;
            let matrix = instance?.matrices?.[Math.min(frameIndex, instance.matrices.length - 1)] ??
                instance?.matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
            let startFrame = 0;
            let duration = 1;
            let tweenType = "none";
            if (span && frameIndex < span.start) {
                // The lead hold before the span shows the start keyframe's pose.
                matrix = span.matrices[0];
            } else if (span && frameIndex >= span.start && frameIndex <= span.end) {
                const endFrame = frameIndex === span.end;
                matrix = endFrame ? span.matrices[span.matrices.length - 1] : span.matrices[0];
                startFrame = endFrame ? span.end : span.start;
                duration = endFrame ? 1 : span.end - span.start;
                tweenType = endFrame ? "none" : "motion";
            } else if (span && frameIndex > span.end) {
                matrix = span.matrices[span.matrices.length - 1];
                startFrame = span.end;
            }
            return {
                elements: [
                    {
                        elementType: "instance",
                        instanceType: "symbol",
                        symbolType,
                        libraryItem: item,
                        matrix,
                        ...(instance?.firstFrame === null ? {} : { firstFrame: instance?.firstFrame ?? 0 }),
                        ...(instance?.loop === null ? {} : { loop: instance?.loop ?? "loop" }),
                        ...(instance?.alpha !== undefined
                            ? { colorMode: "alpha", colorAlphaPercent: instance.alpha }
                            : {}),
                        ...(instance?.filters ? { filters: [{ name: "blur" }] } : {}),
                        ...(instance?.visible !== undefined ? { visible: instance.visible } : {}),
                        ...(instance?.blendMode !== undefined ? { blendMode: instance.blendMode } : {}),
                    },
                ],
                startFrame,
                duration,
                tweenType,
            };
        };
        const maskedContentInstance = maskOption.maskedInstance;
        const maskedContentSpec = maskedContentInstance
            ? (options.symbols ?? []).find((symbol) => symbol.name === maskedContentInstance.symbol)
            : undefined;
        const maskedContentItem = maskedContentSpec ? symbolTimelines.get(maskedContentSpec.name) : undefined;
        if (maskedContentInstance && !maskedContentItem) {
            throw new Error(`Unknown stage masked instance symbol ${maskedContentInstance.symbol}`);
        }
        if (
            maskedContentInstance?.span &&
            maskedContentInstance.span.matrices.length !==
                maskedContentInstance.span.end - maskedContentInstance.span.start + 1
        ) {
            throw new Error("stageMask maskedInstance span needs one matrix per span frame");
        }
        const maskedStageInstance = maskOption.maskedSymbol
            ? symbolInstances.find((instance) => instance.libraryItem?.name === maskOption.maskedSymbol)
            : undefined;
        if (maskOption.maskedSymbol && !maskedStageInstance) {
            throw new Error(`Unknown stage mask symbol ${maskOption.maskedSymbol}`);
        }
        const maskedContent: object[] = maskedStageInstance ? [maskedStageInstance] : [shape];
        const secondMaskedStageInstance = maskOption.secondMaskedSymbol
            ? symbolInstances.find((instance) => instance.libraryItem?.name === maskOption.secondMaskedSymbol)
            : undefined;
        if (maskOption.secondMaskedSymbol && !secondMaskedStageInstance) {
            throw new Error(`Unknown second masked symbol ${maskOption.secondMaskedSymbol}`);
        }
        const secondMaskedContent: object[] = secondMaskedStageInstance ? [secondMaskedStageInstance] : maskedContent;
        /**
         * Resolves the contour set one frame reads from a Shape span.
         * @param spans Spans with one contour set per frame.
         * @param frameIndex Zero-based frame.
         * @returns Fills, holes and keyframe metadata, or undefined outside every span.
         */
        const spanSetAt = (
            spans: (typeof firstMaskSpec)["pointSets"],
            frameIndex: number,
        ):
            | {
                  fills: [number, number][][];
                  holes: [number, number][][];
                  startFrame: number;
                  duration: number;
                  tweenType?: string;
              }
            | undefined => {
            let held:
                | {
                      fills: [number, number][][];
                      holes: [number, number][][];
                      startFrame: number;
                      duration: number;
                      tweenType?: string;
                  }
                | undefined;
            for (const span of spans) {
                if (frameIndex >= span.start && frameIndex <= span.end) {
                    const endOfSpan = frameIndex === span.end;
                    const set = span.frames[endOfSpan ? span.frames.length - 1 : 0];
                    // Real Animate reports one keyframe start per held run; a Shape span's frames hold
                    // its start until conversion writes one keyframe per frame.
                    return {
                        fills: set.fills,
                        holes: set.holes,
                        startFrame: endOfSpan ? span.end : span.start,
                        duration: endOfSpan ? 1 : span.end - span.start,
                        ...(endOfSpan ? {} : { tweenType: "shape" }),
                    };
                }
                if (frameIndex > span.end) {
                    // A frame after a span holds the terminal keyframe's shape.
                    const set = span.frames[span.frames.length - 1];
                    held = { fills: set.fills, holes: set.holes, startFrame: span.end, duration: 1 };
                }
            }
            return held;
        };
        /**
         * Builds one mask layer frame for one mask spec.
         * @param maskOption One mask layer's fixture spec.
         * @param frameIndex Zero-based frame.
         * @returns Mask frame record.
         */
        const maskFrame = (maskOption: typeof firstMaskSpec, frameIndex: number) => {
            if (maskOption.instance) {
                const frame = instanceSpanFrame(
                    frameIndex,
                    maskOption.instance,
                    maskInstanceItem,
                    maskInstanceSpec?.symbolType,
                    maskFrameCount,
                );
                const later = maskOption.instance.laterKeyframe;
                if (later && frameIndex >= later.frame) {
                    return {
                        elements: [{ ...frame.elements[0], matrix: later.matrix }],
                        startFrame: later.frame,
                        duration: 1,
                        tweenType: "none",
                    };
                }
                return frame;
            }
            // Before conversion Animate returns the start shape on every in-span frame; the terminal
            // keyframe holds the authored end shape (live probe, verification-runs/mask-shape-tween-probe).
            let startFrame = 0;
            let duration = 1;
            let tweenType = maskOption.tween ? "motion" : "none";
            let filled: [number, number][][] = [
                maskOption.points[Math.min(frameIndex, maskOption.points.length - 1)],
                ...maskOption.fills,
            ];
            let holes: [number, number][][] = [...maskOption.holes];
            // Multi-contour sets win over the single-contour spans, as each list did in turn.
            const spanSet = spanSetAt(maskOption.shapeSets, frameIndex) ?? spanSetAt(maskOption.pointSets, frameIndex);
            if (spanSet) {
                filled = spanSet.fills;
                holes = spanSet.holes;
                startFrame = spanSet.startFrame;
                duration = spanSet.duration;
                if (spanSet.tweenType !== undefined) {
                    tweenType = spanSet.tweenType;
                }
            }
            if (maskOption.frameSets.length) {
                const frameSet = maskOption.frameSets[Math.min(frameIndex, maskOption.frameSets.length - 1)];
                if (frameSet.fills) {
                    filled = frameSet.fills;
                }
                if (frameSet.holes) {
                    holes = frameSet.holes;
                }
            }
            const shapeContours: object[] = [];
            for (const [fillIndex, fill] of filled.entries()) {
                shapeContours.push(stageMaskContour(fill, Boolean(maskOption.stroke) && fillIndex === 0));
            }
            for (const hole of holes) {
                shapeContours.push(stageMaskContour(hole, false, "noFill"));
            }
            if (maskOption.unsupportedFillContour) {
                // readRectangle reports a supported solid contour beside this fill as `non-solid-fill`,
                // which the mask plan must reject rather than hide.
                shapeContours.push({ interior: true, fill: { style: "bitmapFill", color: "#00000000" } });
            }
            return {
                elements: [{ elementType: "shape", contours: shapeContours }],
                startFrame,
                duration,
                tweenType,
            };
        };
        /**
         * Builds one masked layer frame.
         * @param frameIndex Zero-based frame.
         * @param content Masked element(s) this layer holds (per-layer override for one shared mask).
         * @returns Masked frame record.
         */
        const maskedFrame = (frameIndex: number, content: object[] = maskedContent) => {
            const overrides = maskOption.maskedFrames;
            const override =
                maskedStageInstance || !overrides ? undefined : overrides[Math.min(frameIndex, overrides.length - 1)];
            if (override?.points) {
                return {
                    elements: [
                        {
                            elementType: "shape",
                            contours: [stageMaskContour(override.points, false)],
                            ...(override.matrix ? { matrix: override.matrix } : {}),
                        },
                    ],
                    startFrame: 0,
                    tweenType: "none",
                };
            }
            if (maskedContentInstance) {
                const frame = instanceSpanFrame(
                    frameIndex,
                    maskedContentInstance,
                    maskedContentItem,
                    maskedContentSpec?.symbolType,
                    maskFrameCount,
                );
                const laterKeyframe = maskedContentInstance.laterKeyframe;
                if (laterKeyframe && frameIndex >= laterKeyframe.frame) {
                    return {
                        elements: [{ ...frame.elements[0], matrix: laterKeyframe.matrix }],
                        startFrame: laterKeyframe.frame,
                        duration: 1,
                        tweenType: "none",
                    };
                }
                return frame;
            }
            let element: object = content[0];
            if (override?.matrix) {
                element = { ...element, matrix: override.matrix };
            }
            return { elements: [element], startFrame: 0, tweenType: maskOption.maskedTween ?? "none" };
        };
        /**
         * Builds the normal layer above the mask; its second frame holds two elements.
         * @param frameIndex Zero-based frame.
         * @returns Layer frame record.
         */
        const aboveFrame = (frameIndex: number) => ({
            elements: frameIndex === 0 ? [shape] : [shape, shape],
            startFrame: 0,
            tweenType: "none",
        });
        const aboveSymbol =
            maskOption.aboveLayer === "split-symbol" || maskOption.aboveLayer === "symbol"
                ? symbolInstances[0]
                : undefined;
        if ((maskOption.aboveLayer === "split-symbol" || maskOption.aboveLayer === "symbol") && !aboveSymbol) {
            throw new Error("stageMask.aboveLayer split-symbol needs one stage symbol");
        }
        /**
         * Builds one mask layer record with the spans its copied version converts.
         * @param name Layer name.
         * @param spec Mask layer fixture spec.
         * @returns Mask layer record.
         */
        const maskLayer = (name: string, spec: typeof firstMaskSpec) => ({
            name,
            layerType: "mask",
            shapeSpans: spec.shapeSpans,
            shapeSets: spec.shapeSets,
            maskClassicSpan: spec.instance?.span,
            frames: Array.from({ length: maskFrameCount }, (_, frameIndex) => maskFrame(spec, frameIndex)),
        });
        /**
         * Builds one masked layer record with the content span its copied version converts.
         * @param name Layer name.
         * @param content Masked element(s) this layer holds.
         * @returns Masked layer record.
         */
        const maskedLayer = (name: string, content: object[] = maskedContent) => ({
            name,
            layerType: "masked",
            maskedClassicSpan: maskedContentInstance?.span,
            frames: Array.from({ length: maskFrameCount }, (_, frameIndex) => maskedFrame(frameIndex, content)),
        });
        const firstMaskedNames = [maskOption.name ?? "Masked"];
        if (maskOption.secondMaskedLayer) {
            firstMaskedNames.push("Masked2");
        }
        if (maskOption.thirdMaskedLayer) {
            firstMaskedNames.push("Masked3");
        }
        const pairLayers = [
            { maskName: maskOption.name ?? "Mask", spec: firstMaskSpec, maskedNames: firstMaskedNames },
        ];
        if (maskOption.secondMaskLayer) {
            pairLayers.push({ maskName: "Mask2", spec: secondMaskSpec, maskedNames: ["Masked4"] });
        }
        const betweenPairLayers: typeof layers = [];
        if (maskOption.aboveSecondPair === "split") {
            betweenPairLayers.push({
                name: "AboveSecond",
                layerType: "normal",
                frames: Array.from({ length: maskFrameCount }, (_, frameIndex) => aboveFrame(frameIndex)),
            });
        }
        layers = [
            ...(maskOption.aboveLayer === "split" || maskOption.aboveLayer === "split-symbol"
                ? [
                      {
                          name: "Above",
                          layerType: "normal",
                          frames: Array.from({ length: maskFrameCount }, (_, frameIndex) => aboveFrame(frameIndex)),
                      },
                  ]
                : []),
            ...(aboveSymbol
                ? [
                      {
                          name: aboveSymbol.libraryItem?.name ?? "AboveClip",
                          layerType: "normal",
                          frames: Array.from({ length: maskFrameCount }, () => ({
                              elements: [aboveSymbol],
                              startFrame: 0,
                              tweenType: "none",
                          })),
                      },
                  ]
                : []),
            ...(maskOption.maskOnMask ? [maskLayer("OuterMask", { ...firstMaskSpec, instance: undefined })] : []),
            ...pairLayers.flatMap((pair, pairIndex) => [
                maskLayer(pair.maskName, pair.spec),
                ...pair.maskedNames.map((name) =>
                    maskedLayer(name, name === "Masked2" ? secondMaskedContent : maskedContent),
                ),
                ...(pairIndex === 0 ? betweenPairLayers : []),
            ]),
        ];
        // Animate reports the mask layer as every masked layer's parent (stage probe 2026-11-29).
        for (let index = 0; index < layers.length; index++) {
            if (layers[index].layerType !== "mask") {
                continue;
            }
            for (let below = index + 1; below < layers.length && layers[below].layerType === "masked"; below++) {
                layers[below].parentLayer = layers[index];
            }
        }
        if (maskOption.maskOnMask) {
            // A mask layer that is itself masked: the outer mask's target is the inner mask stack.
            const outerMask = layers.find((layer) => layer.name === "OuterMask");
            const innerMask = layers.find((layer) => layer.layerType === "mask" && layer !== outerMask);
            if (outerMask && innerMask) {
                innerMask.parentLayer = outerMask;
            }
        }
        if (maskOption.maskInFolder) {
            // A folder parent only groups the mask; the mask still tops its own stack.
            const folder = {
                name: "MaskFolder",
                layerType: "folder",
                frames: Array.from({ length: maskFrameCount }, () => ({
                    elements: [],
                    startFrame: 0,
                    tweenType: "none",
                })),
            };
            layers.unshift(folder);
            const firstMask = layers.find((layer) => layer.layerType === "mask");
            if (firstMask) {
                firstMask.parentLayer = folder;
            }
        }
        if (maskOption.maskedParent === "other") {
            const decoy = {
                name: "ParentDecoy",
                layerType: "normal",
                frames: Array.from({ length: maskFrameCount }, () => ({
                    elements: [],
                    startFrame: 0,
                    tweenType: "none",
                })),
            };
            layers.push(decoy);
            const maskedIndex = layers.findIndex((layer) => layer.layerType === "masked");
            layers[maskedIndex].parentLayer = decoy;
        } else if (maskOption.maskedParent === "none") {
            const maskedIndex = layers.findIndex((layer) => layer.layerType === "masked");
            layers[maskedIndex].parentLayer = null;
        } else if (maskOption.maskedParent === "unset") {
            const maskedIndex = layers.findIndex((layer) => layer.layerType === "masked");
            delete layers[maskedIndex].parentLayer;
        }
    } else if (options.sameLayerSymbolShape) {
        layers = [
            {
                name: "Mixed",
                layerType: "normal",
                frames: Array.from({ length: symbolFrameCount }, () => ({
                    startFrame: 0,
                    elements: [shape, ...symbolInstances],
                })),
            },
        ];
    } else if (options.symbols) {
        // Symbols may share a stage layer (default: one layer each); a swap is two exposures over
        // disjoint frames on the same layer.
        const layerGroups = new Map<number, number[]>();
        /**
         * Reads a symbol's first exposed frame: its own start, else the shared symbol start, else 0.
         * @param symbol Stage symbol fixture.
         * @param symbol.stageStartFrame Fixture's first exposed frame, when it sets one.
         * @returns Zero-based first exposed frame.
         */
        const exposureStart = (symbol: { stageStartFrame?: number }) =>
            symbol.stageStartFrame ?? options.symbolStartFrame ?? 0;
        /**
         * Reads the keyframe that holds one frame: the exposure start, advanced by fixture keyframes.
         * @param symbol Stage symbol fixture.
         * @param symbol.stageStartFrame Fixture's first exposed frame, when it sets one.
         * @param symbol.keyframes Zero-based frames that start a new keyframe, when the fixture sets them.
         * @param frameIndex Zero-based frame being read.
         * @returns Zero-based start frame of the keyframe that holds the frame.
         */
        const keyframeStart = (symbol: { stageStartFrame?: number; keyframes?: number[] }, frameIndex: number) => {
            let start = exposureStart(symbol);
            for (const keyframe of symbol.keyframes ?? []) {
                if (keyframe > start && keyframe <= frameIndex) {
                    start = keyframe;
                }
            }
            return start;
        };
        stageSymbols.forEach((symbol, index) => {
            const layerIndex = symbol.stageLayer ?? index;
            layerGroups.set(layerIndex, [...(layerGroups.get(layerIndex) ?? []), index]);
        });
        layers = [...layerGroups.entries()]
            .sort(([left], [right]) => left - right)
            .map(([, indices]) => ({
                name: stageSymbols[indices[0]].name,
                layerType: "normal",
                frames: Array.from({ length: symbolFrameCount }, (_, frameIndex) => {
                    const present = indices.filter((index) => {
                        const symbol = stageSymbols[index];
                        const end = symbol.stageEndFrame ?? symbolFrameCount - 1;
                        return frameIndex >= exposureStart(symbol) && frameIndex <= end;
                    });
                    const holding = present[0] === undefined ? undefined : stageSymbols[present[0]];
                    return {
                        startFrame: holding ? keyframeStart(holding, frameIndex) : 0,
                        elements: present.map((index) => {
                            const symbol = stageSymbols[index];
                            // A fixture can swap the layer slot to a raw shape on chosen frames.
                            if (symbol.shapeFrames?.includes(frameIndex)) {
                                return shape;
                            }
                            const instance = symbolInstances[index];
                            // A keyframe whose exposure starts on an earlier frame holds its own matrix.
                            const keyframeMatrix = Object.entries(symbol.keyframeMatrices ?? {})
                                .filter(([keyframe]) => Number(keyframe) <= frameIndex)
                                .sort(([left], [right]) => Number(left) - Number(right))
                                .at(-1)?.[1];
                            const positioned = keyframeMatrix ? { ...instance, matrix: keyframeMatrix } : instance;
                            // A behavior switch on an unchanged placement: the item keeps its type,
                            // while this frame's instance plays as the override (e.g. Graphic lead).
                            const frameType = symbol.symbolTypes?.[frameIndex];
                            const typed = frameType ? { ...positioned, symbolType: frameType } : positioned;
                            // Animate returns undefined for a MovieClip's firstFrame; this mock reports a changing
                            // inner frame (stricter) to prove sameInstance ignores it. A Graphic keeps its authored setting.
                            const symbolType = String(symbol.symbolType || symbolTimelines.get(symbol.name)?.itemType);
                            if (symbolType !== "movie clip") {
                                return typed;
                            }
                            return { ...typed, firstFrame: frameIndex - exposureStart(symbol) };
                        }),
                    };
                }),
            }));
    } else if (options.multipleShapes) {
        layers = [
            {
                name: "Front",
                layerType: "normal",
                frames: [{ elements: [secondShape] }, { elements: [secondShape] }],
            },
            { name: "Back", layerType: "normal", frames: [{ elements: [shape] }, { elements: [shape] }] },
        ];
    } else {
        layers = [{ name: "Shapes", layerType: "normal", frames }];
    }
    if (options.stageElementReads) {
        const counter = options.stageElementReads;
        for (const layer of layers) {
            layer.frames = layer.frames.map((frame) => {
                const held = frame.elements;
                return Object.defineProperty({ ...frame }, "elements", {
                    get() {
                        counter.count++;
                        return held;
                    },
                });
            });
        }
    }
    const spans = options.tweenSpans ?? (options.tweenSpan ? [options.tweenSpan] : []);
    // Animate keeps the start matrix on every in-span frame until the span is converted to keyframes.
    for (const span of spans) {
        const tweenType = span.motionObject ? "motion object" : "motion";
        const spanLayer = span.layer ?? 0;
        // A mask fixture can keep its span layer below raw layers, where the symbol is not
        // symbolInstances[spanLayer]; fall back to the instance that layer actually holds.
        const spanElements = (layers[spanLayer]?.frames?.[span.start]?.elements ?? []) as {
            elementType?: string;
            instanceType?: string;
        }[];
        const instance =
            symbolInstances[spanLayer] ??
            (spanElements.find(
                (element) => element && element.elementType === "instance" && element.instanceType === "symbol",
            ) as (typeof symbolInstances)[number] | undefined);
        if (!instance) {
            throw new Error(`fixture span layer ${spanLayer} holds no symbol instance`);
        }
        const spanItem = span.libraryItem ? symbolTimelines.get(span.libraryItem) : undefined;
        const endItem = span.endLibraryItem ? symbolTimelines.get(span.endLibraryItem) : undefined;
        if (span.libraryItem && !spanItem) {
            throw new Error(`fixture span names an unknown library item: ${span.libraryItem}`);
        }
        if (span.matrices.length !== span.end - span.start + 1) {
            throw new Error(
                `fixture span ${span.start}-${span.end} needs ${span.end - span.start + 1} matrices, got ${span.matrices.length}`,
            );
        }
        for (let frameIndex = span.start; frameIndex <= span.end; frameIndex++) {
            // A Motion object's span runs through its terminal keyframe; Classic's end keyframe is plain.
            const inSpan = span.motionObject || frameIndex < span.end;
            const spanFrameItem = frameIndex === span.end && endItem ? endItem : spanItem;
            // The start and end keyframes carry their own color effect; in-span Classic frames keep
            // the placement's (usually none) until conversion writes the interpolated alpha. A
            // Motion color effect is one instance property, so every frame of its span reads it.
            let spanColorMode = instance.colorMode;
            let spanColorAlphaPercent = instance.colorAlphaPercent;
            if (frameIndex === span.start || (span.motionObject && frameIndex <= span.end)) {
                spanColorMode = span.startColorMode;
                spanColorAlphaPercent = span.startColorAlphaPercent;
            } else if (frameIndex === span.end && span.endColorMode !== undefined) {
                spanColorMode = span.endColorMode;
                spanColorAlphaPercent = span.endColorAlphaPercent;
            }
            const element: Record<string, unknown> = {
                ...instance,
                ...(spanFrameItem ? { libraryItem: spanFrameItem } : {}),
                ...(span.symbolType ? { symbolType: span.symbolType } : {}),
                matrix: span.matrices[inSpan ? 0 : span.end - span.start],
                colorMode: spanColorMode,
                colorAlphaPercent: spanColorAlphaPercent,
            };
            if (span.motionObject) {
                // Motion frames interpolate only through live property reads; the matrix stays stale.
                /** Reads one frame's span matrix, clamped to the span.
                 * @param index Frame offset from the span start.
                 * @returns Matrix at that offset.
                 */
                const frameAt = (index: number) =>
                    span.matrices[Math.max(0, Math.min(span.matrices.length - 1, index))];
                defineMotionPose(element, () => frameAt(poseFrame - span.start));
            }
            layers[spanLayer].frames[frameIndex] = {
                startFrame: inSpan ? span.start : span.end,
                duration: inSpan ? span.end - span.start : 1,
                tweenType: inSpan ? tweenType : "none",
                tweenEasing: span.ease,
                hasCustomEase: span.customEase,
                motionTweenRotate: span.motionTweenRotate ?? "auto",
                motionTweenRotateTimes: span.motionTweenRotateTimes,
                ...(span.motionObject
                    ? {
                          getMotionObjectXML: () => {
                              if (span.motionXMLFailure) {
                                  throw new Error("fixture motion XML read failed");
                              }
                              return span.motionXML ?? DEFAULT_MOTION_XML;
                          },
                      }
                    : {}),
                elements: [element],
            };
        }
    }
    // Non-span stage frames normally repeat the placed instance; override them for held-pose fixtures.
    // Both maps target the first span's stage layer (the harness models one tween layer).
    const stageLayer = spans[0]?.layer ?? 0;
    const stageOverrides: Array<{
        frame: number;
        patch: { matrix?: StageMatrix; colorMode?: string; colorAlphaPercent?: number };
    }> = [];
    for (const [frameText, matrix] of Object.entries(options.stageMatrices ?? {})) {
        stageOverrides.push({ frame: Number(frameText), patch: { matrix } });
    }
    for (const [frameText, colorMode] of Object.entries(options.stageColorModes ?? {})) {
        stageOverrides.push({ frame: Number(frameText), patch: { colorMode } });
    }
    for (const [frameText, colorAlphaPercent] of Object.entries(options.stageAlphaPercents ?? {})) {
        stageOverrides.push({ frame: Number(frameText), patch: { colorAlphaPercent } });
    }
    for (const { frame: frameIndex, patch } of stageOverrides) {
        const frame = layers[stageLayer].frames[frameIndex];
        if (!frame?.elements.length) {
            throw new Error(`fixture stage override frame ${frameIndex} has no element`);
        }
        layers[stageLayer].frames[frameIndex] = {
            ...frame,
            elements: [{ ...frame.elements[0], ...patch }],
        };
    }
    const stageLastFrame = Math.max(...layers.map((layer) => layer.frames.length)) - 1;
    const timeline = {
        currentLayer: 0,
        layers,
        /** Frame selection used by the Motion XML probe; Animate always has one selected frame. */
        selectedFrames: [0, 0, 1] as number[] | null,
        /** Records the selected frame range for a Motion XML read; Animate marks the document modified. */
        setSelectedFrames(start: number, end: number) {
            timeline.selectedFrames = [timeline.currentLayer, start, end];
            if (activeDoc === copyDoc) {
                copyDirty = true;
            } else {
                originalDirty = true;
            }
        },
        /** Reads the selected frame range. */
        getSelectedFrames() {
            return timeline.selectedFrames ?? [];
        },
        get currentFrame() {
            return currentFrame;
        },
        set currentFrame(value: number) {
            // Injected failure: the original rejects any playhead write.
            if (options.restoreFrameError) {
                throw new Error("fixture original frame restore failed");
            }
            currentFrame = value;
            poseFrame = value;
            // Switch away only after the last extracted frame, so the restore must refuse.
            if (options.foreignActiveAfterExtraction && value === stageLastFrame) {
                if (openDocuments.indexOf(foreignDoc) < 0) {
                    openDocuments.push(foreignDoc);
                }
                activeDoc = foreignDoc;
            }
        },
    };
    // Injected failure: the export cannot read the original timeline's edit context.
    if (options.libraryItemError === "original" || options.libraryItemError === "both") {
        Object.defineProperty(timeline, "libraryItem", {
            get() {
                throw new Error("original library item context failed");
            },
        });
    }
    const editedItems: string[] = [];
    let modifiedCallCount = 0;
    let originalDirty = options.isModified ?? false;
    let copyDirty = false;
    const doc = {
        saveAsCopy,
        pathURI: options.pathURI ?? "file:///movie.fla",
        docClass: options.docClass,
        as3SourcePath: options.as3SourcePath,
        type: options.documentType,
        name: "movie.fla",
        frameRate: 24,
        width: 100,
        height: 100,
        currentTimeline: options.sceneIndex ?? 0,
        isModified: options.noIsModified
            ? undefined
            : () => {
                  modifiedCallCount++;
                  if (options.foreignActiveWhenDecidingCopy && !openDocuments.includes(foreignDoc)) {
                      openDocuments.push(foreignDoc);
                      activeDoc = foreignDoc;
                  }
                  return originalDirty;
              },
        getTimeline: () => originalGetTimeline(),
        exitEditMode: () => {
            editingSymbolName = null;
            editItemContextActive = false;
        },
        library: {
            get items() {
                if (options.libraryItemReads) {
                    options.libraryItemReads.count++;
                }
                return [...symbolTimelines.values()];
            },
            editItem: (name: string) => {
                editedItems.push(name);
                // Like real Animate: entering a Library timeline marks the active document modified.
                if (activeDoc === copyDoc) {
                    copyDirty = true;
                } else {
                    originalDirty = true;
                }
                editingSymbolName = name;
            },
        },
    };
    let activeDoc: Record<string, unknown> = doc;
    let copyDoc: Record<string, unknown> = {};
    let copyPathURI = "";
    let copyExists = false;
    let removeThrewOnce = false;
    let closeAttempted = false;
    let removeDeletedThenThrew = false;
    let removeAttempts = 0;
    const copyEvents: string[] = [];
    const openDocuments: Record<string, unknown>[] = [doc];
    let preexistingClosed = 0;
    const staleDoc = {
        name: "stale.fla",
        pathURI: "file:///stale.fla",
        isModified: () => false,
        close: () => {
            preexistingClosed++;
            const index = openDocuments.indexOf(staleDoc);
            if (index >= 0) {
                openDocuments.splice(index, 1);
            }
            activeDoc = doc;
        },
    };
    if (options.unrelatedUnsavedDocument) {
        openDocuments.push({ name: "untitled-1.fla", isModified: () => false, close: () => {} });
    }
    if (options.openThrowsWithPreexistingActiveAtCopyPath || options.openReturnsPreexistingDocument) {
        openDocuments.push(staleDoc);
    }
    let foreignClosed = 0;
    let existingClosed = 0;
    let snapshotDocClosed = 0;
    let candidateCollisionPath = "";
    let existingCandidateFilePath = "";
    let documentsUnavailableAfterSaveNow = false;
    let documentsEmptyAfterSaveNow = false;
    let documentsThrowAfterOpenNow = false;
    let documentsInvalidAfterOpenNow = false;
    const foreignDoc = {
        name: "other.fla",
        pathURI: "file:///other.fla",
        isModified: () => false,
        close: () => {
            foreignClosed++;
        },
    };
    /** Creates the disposable fixture copy.
     * @param pathURI Copy destination.
     * @returns Whether the copy was saved.
     */
    function saveAsCopy(pathURI: string) {
        copyEvents.push(`saveAsCopy:${pathURI}`);
        copyPathURI = pathURI;
        copyExists = true;
        if (options.saveAsCopyError) {
            // The file exists but this run cannot confirm ownership of a complete copy.
            throw new Error("copy save failed");
        }
        documentsUnavailableAfterSaveNow = options.documentsUnavailableAfterSave === true;
        documentsEmptyAfterSaveNow = options.documentsEmptyAfterSave === true;
        if (options.snapshotConflictDocument) {
            openDocuments.push({
                name: "claiming-copy.fla",
                pathURI,
                isModified: () => false,
                close: () => {
                    existingClosed++;
                },
            });
        }
        if (options.snapshotPathGetterError) {
            const throwingDoc: Record<string, unknown> = {
                name: "throwing-path.fla",
                isModified: () => false,
                close: () => {
                    snapshotDocClosed++;
                },
            };
            Object.defineProperty(throwingDoc, "pathURI", {
                get() {
                    throw new Error("snapshot path failed");
                },
            });
            openDocuments.push(throwingDoc);
        }
        copySymbolTimelines = new Map(
            symbolSpecs.map(
                (symbol) =>
                    [
                        symbol.name,
                        buildSymbolItem(
                            symbol,
                            () => {
                                copyDirty = true;
                            },
                            { points, solidContour, convertCalls },
                        ),
                    ] as const,
            ),
        );
        bindNestedItems(copySymbolTimelines);
        // The copy's stage instances are their own element objects and point at the copy's Library
        // items: the JSFL readSymbol follows instance.libraryItem.timeline.
        const copyLayers = timeline.layers.map((layer) => ({
            ...layer,
            frames: layer.frames.map((frame) => ({
                ...frame,
                elements: (frame.elements as Record<string, unknown>[]).map((element) => {
                    const copyElement = Object.create(
                        Object.getPrototypeOf(element),
                        Object.getOwnPropertyDescriptors(element),
                    ) as Record<string, unknown>;
                    const itemRef = element.libraryItem as { name?: string } | undefined;
                    const copyItem = itemRef?.name ? copySymbolTimelines.get(String(itemRef.name)) : undefined;
                    if (copyItem) {
                        copyElement.libraryItem = copyItem;
                    }
                    return copyElement;
                }),
            })),
        }));
        if (options.stageElementReads) {
            const counter = options.stageElementReads;
            for (const layer of copyLayers) {
                for (const frame of layer.frames) {
                    const held = frame.elements;
                    Object.defineProperty(frame, "elements", {
                        get() {
                            counter.count++;
                            return held;
                        },
                    });
                }
            }
        }
        // Real-Animate probe verification-runs/mask-parent-identity-probe-20261129T072250Z/ measured
        // the copy's masked_layer.parentLayer === the copy's mask_layer (parentInCopy 0,
        // parentInOriginal -1); model the copy as rebinding to the copied layer.
        timeline.layers.forEach((layer, index) => {
            const parentIndex = layer.parentLayer
                ? timeline.layers.findIndex((candidate) => candidate === layer.parentLayer)
                : -1;
            if (parentIndex >= 0) {
                copyLayers[index].parentLayer = copyLayers[parentIndex];
            } else if (layer.parentLayer) {
                delete copyLayers[index].parentLayer;
            }
        });
        // The copy shows the same document at its own playhead, which starts where the original was.
        let copyFrame = timeline.currentFrame;
        const copyTimeline = {
            currentLayer: timeline.currentLayer,
            layers: copyLayers,
            /** Copy-timeline selection used by the Motion XML probe. */
            selectedFrames: timeline.selectedFrames ?? null,
            /** Records a copy-timeline selection; Animate marks the copy modified. */
            setSelectedFrames(start: number, end: number) {
                copyTimeline.selectedFrames = [copyTimeline.currentLayer, start, end];
                copyDirty = true;
            },
            /** Reads the copy-timeline selection. */
            getSelectedFrames() {
                return copyTimeline.selectedFrames ?? [];
            },
            get currentFrame() {
                return copyFrame;
            },
            set currentFrame(value: number) {
                copyFrame = value;
                poseFrame = value;
            },
            // Like real Animate (probe): every converted frame becomes a keyframe that still reads "motion".
            convertToKeyframes: (from: number, to: number) => {
                convertCalls.push([copyTimeline.currentLayer, from, to]);
                if (options.convertFails === "throw") {
                    throw new Error("fixture conversion failed");
                }
                if (options.convertFails === "noop") {
                    return;
                }
                const copyFrames = copyLayers[copyTimeline.currentLayer].frames;
                // A converted masked-content Classic span keeps reading "motion" per frame, with its
                // own interpolated matrix, exactly like the mask layer's converted instance.
                const maskedClassic = copyLayers[copyTimeline.currentLayer].maskedClassicSpan;
                if (copyLayers[copyTimeline.currentLayer].layerType === "masked" && maskedClassic) {
                    for (let frameIndex = from; frameIndex < to; frameIndex++) {
                        copyFrames[frameIndex] = {
                            ...copyFrames[frameIndex],
                            startFrame: frameIndex,
                            duration: 1,
                            tweenType: "motion",
                            elements: [
                                {
                                    ...copyFrames[frameIndex].elements[0],
                                    matrix: maskedClassic.matrices[frameIndex - maskedClassic.start],
                                },
                            ],
                        };
                    }
                    return;
                }
                // A converted Classic mask instance keeps reading "motion" on every converted
                // keyframe, with its own interpolated matrix (probe mask-instance-probe-20261129T090101Z-props).
                const maskClassic = copyLayers[copyTimeline.currentLayer].maskClassicSpan;
                if (copyLayers[copyTimeline.currentLayer].layerType === "mask" && maskClassic) {
                    for (let frameIndex = from; frameIndex < to; frameIndex++) {
                        copyFrames[frameIndex] = {
                            ...copyFrames[frameIndex],
                            startFrame: frameIndex,
                            duration: 1,
                            tweenType: "motion",
                            elements: [
                                {
                                    ...copyFrames[frameIndex].elements[0],
                                    matrix: maskClassic.matrices[frameIndex - maskClassic.start],
                                },
                            ],
                        };
                    }
                    return;
                }
                // The copy's mask Shape spans: real Animate turns every span frame into a keyframe that
                // reads its true intermediate contour (live probe verification-runs/mask-shape-tween-probe).
                const maskSpans = copyLayers[copyTimeline.currentLayer].shapeSpans ?? [];
                if (copyLayers[copyTimeline.currentLayer].layerType === "mask" && maskSpans.length > 0) {
                    for (let frameIndex = from; frameIndex < to; frameIndex++) {
                        const span = maskSpans.find((entry) => frameIndex >= entry.start && frameIndex <= entry.end);
                        if (!span) {
                            continue;
                        }
                        copyFrames[frameIndex] = {
                            ...copyFrames[frameIndex],
                            startFrame: frameIndex,
                            duration: 1,
                            tweenType: "shape",
                            elements: [
                                {
                                    elementType: "shape",
                                    contours: [stageMaskContour(span.points[frameIndex - span.start], false)],
                                },
                            ],
                        };
                    }
                    return;
                }
                // Multi-contour Shape spans: every converted frame keeps the set's fill/hole counts
                // and writes that frame's own contours.
                const maskSets = copyLayers[copyTimeline.currentLayer].shapeSets ?? [];
                if (copyLayers[copyTimeline.currentLayer].layerType === "mask" && maskSets.length > 0) {
                    for (let frameIndex = from; frameIndex < to; frameIndex++) {
                        const span = maskSets.find((entry) => frameIndex >= entry.start && frameIndex <= entry.end);
                        if (!span) {
                            continue;
                        }
                        const set = span.frames[frameIndex - span.start];
                        const contours = [
                            ...set.fills.map((points) => stageMaskContour(points, false)),
                            ...set.holes.map((points) => stageMaskContour(points, false, "noFill")),
                        ];
                        copyFrames[frameIndex] = {
                            ...copyFrames[frameIndex],
                            startFrame: frameIndex,
                            duration: 1,
                            tweenType: "shape",
                            elements: [{ elementType: "shape", contours }],
                        };
                    }
                    return;
                }
                for (let frameIndex = from; frameIndex < to; frameIndex++) {
                    const activeSpan = spans.find(
                        (entry) =>
                            (entry.layer ?? 0) === copyTimeline.currentLayer &&
                            frameIndex >= entry.start &&
                            frameIndex <= entry.end,
                    );
                    if (!activeSpan) {
                        continue;
                    }
                    const spanMatrix =
                        options.convertedFrameMatrices?.[frameIndex] ??
                        activeSpan.matrices[frameIndex - activeSpan.start];
                    if (!spanMatrix) {
                        throw new Error(
                            `fixture span ${activeSpan.start}-${activeSpan.end} has no matrix for frame ${frameIndex}`,
                        );
                    }
                    // Animate stores the inner frame it was showing on each converted keyframe (probe:
                    // docs/animate-quirks.md "insertKeyframe stores the displayed inner frame"). A
                    // Graphic advances that playhead from its authored firstFrame; a MovieClip's
                    // authoring preview holds frame 0, so its converted firstFrame stays unmodeled.
                    const spanStartElement = copyFrames[activeSpan.start].elements[0] as {
                        libraryItem?: { itemType?: string; timeline?: { frameCount?: number } };
                        symbolType?: string;
                        firstFrame?: number;
                        loop?: string;
                    };
                    const spanItem = spanStartElement.libraryItem;
                    const spanType = String(spanStartElement.symbolType || spanItem?.itemType);
                    const spanFrameCount = spanItem?.timeline?.frameCount || 1;
                    const spanFirst = Number(spanStartElement.firstFrame) || 0;
                    const spanLoop = String(spanStartElement.loop || "loop");
                    const elapsedInSpan = frameIndex - activeSpan.start;
                    const displayedFrame =
                        spanType === "graphic"
                            ? displayedInnerFrame(spanFirst, spanLoop, elapsedInSpan, spanFrameCount)
                            : undefined;
                    const bakedFirst =
                        options.bakedFirstFrames !== undefined
                            ? options.bakedFirstFrames[elapsedInSpan]
                            : displayedFrame;
                    // Real Animate re-reads interpolated instance alpha on each converted keyframe;
                    // the fixture passes explicit per-frame values or falls back to a linear ramp.
                    const startAlpha =
                        activeSpan.startColorMode === "alpha" ? Number(activeSpan.startColorAlphaPercent ?? 100) : 100;
                    const endAlpha =
                        activeSpan.endColorMode === "alpha" ? Number(activeSpan.endColorAlphaPercent ?? 100) : 100;
                    const alphaSpan = activeSpan.startColorMode === "alpha" || activeSpan.endColorMode === "alpha";
                    let convertedAlpha: number;
                    if (activeSpan.convertAlpha === "stale") {
                        convertedAlpha = startAlpha;
                    } else if (activeSpan.convertAlpha === "missing") {
                        convertedAlpha = Number.NaN;
                    } else {
                        convertedAlpha =
                            activeSpan.convertedAlphaPercents?.[elapsedInSpan] ??
                            startAlpha +
                                ((endAlpha - startAlpha) * elapsedInSpan) /
                                    Math.max(1, activeSpan.end - activeSpan.start);
                    }
                    copyFrames[frameIndex] = {
                        ...copyFrames[frameIndex],
                        startFrame: frameIndex,
                        duration: 1,
                        tweenType: "motion",
                        elements: [
                            {
                                ...copyFrames[frameIndex].elements[0],
                                matrix: spanMatrix,
                                ...(bakedFirst !== undefined ? { firstFrame: bakedFirst } : {}),
                                ...(alphaSpan
                                    ? {
                                          // Real Animate writes interpolated Classic alpha as "advanced".
                                          colorMode: activeSpan.convertAlpha === "advanced" ? "advanced" : "alpha",
                                          colorAlphaPercent: convertedAlpha,
                                      }
                                    : {}),
                            },
                        ],
                    };
                }
            },
        };
        if (options.libraryItemError === "copy" || options.libraryItemError === "both") {
            // Injected failure: the export cannot read the copy timeline's edit context.
            Object.defineProperty(copyTimeline, "libraryItem", {
                get() {
                    throw new Error("copy library item context failed");
                },
            });
        }
        copyStageTimeline = copyTimeline;
        copyEditingSymbolName = null;
        copyDoc = {
            ...doc,
            pathURI,
            currentTimeline: options.copySceneIndex ?? options.sceneIndex ?? 0,
            isModified: () => copyDirty,
            getTimeline: () =>
                (copyEditingSymbolName ? copySymbolTimelines.get(copyEditingSymbolName)?.timeline : undefined) ??
                copyTimeline,
            exitEditMode: () => {
                copyEditingSymbolName = null;
            },
            library: {
                get items() {
                    if (options.libraryItemReads) {
                        options.libraryItemReads.count++;
                    }
                    return [...copySymbolTimelines.values()];
                },
                editItem: (name: string) => {
                    editedItems.push(name);
                    copyDirty = true;
                    copyEditingSymbolName = name;
                },
            },
            close: (save: boolean) => {
                copyEvents.push(`close:${save}`);
                closeAttempted = true;
                if (options.closeError) {
                    throw new Error("copy close failed");
                }
                if (options.closeDirtiesOriginal) {
                    originalDirty = true;
                }
                if (options.closeKeepsDocument) {
                    return;
                }
                if (options.closeLeavesPathlessUnnamedEntry) {
                    const openIndex = openDocuments.indexOf(copyDoc);
                    if (openIndex >= 0) {
                        openDocuments.splice(openIndex, 1);
                    }
                    openDocuments.push({ isModified: () => false, close: () => {} });
                    activeDoc = doc;
                    return;
                }
                if (options.closeKeepsActiveWithoutListing) {
                    const openIndex = openDocuments.indexOf(copyDoc);
                    if (openIndex >= 0) {
                        openDocuments.splice(openIndex, 1);
                    }
                    // The copy stays active but no longer appears in the document list.
                    return;
                }
                if (options.closeReplacesCopyWithUnsavedEntry) {
                    const openIndex = openDocuments.indexOf(copyDoc);
                    if (openIndex >= 0) {
                        openDocuments.splice(openIndex, 1);
                    }
                    openDocuments.push({ name: copyDoc.name, isModified: () => false, close: () => {} });
                    activeDoc = doc;
                    return;
                }
                const openIndex = openDocuments.indexOf(copyDoc);
                if (openIndex >= 0) {
                    openDocuments.splice(openIndex, 1);
                }
                if (options.copyNameThrowsAfterClose) {
                    Object.defineProperty(copyDoc, "name", {
                        get() {
                            throw new Error("copy name read failed");
                        },
                    });
                }
                activeDoc = doc;
            },
        };
        return true;
    }
    const context = createContext({
        fl: {
            get documents() {
                if (options.documentsUnavailableAfterClose && closeAttempted) {
                    return undefined;
                }
                if (options.documentsInvalidFromStart) {
                    return {};
                }
                if (documentsThrowAfterOpenNow) {
                    throw new Error("open documents unavailable after open");
                }
                if (documentsInvalidAfterOpenNow) {
                    return {};
                }
                if (options.documentsUnavailable || documentsUnavailableAfterSaveNow) {
                    return undefined;
                }
                if (documentsEmptyAfterSaveNow) {
                    return [];
                }
                return openDocuments;
            },
            getDocumentDOM: () => activeDoc,
            openDocument: (pathURI: string) => {
                copyEvents.push(`open:${pathURI}`);
                if (options.openDocumentError) {
                    throw new Error(options.openDocumentError);
                }
                if (Object.hasOwn(options, "openDocumentThrowsValue")) {
                    throw options.openDocumentThrowsValue;
                }
                if (
                    options.openThrowsCopyWithNameOnly ||
                    options.openThrowsCopyWithActiveOnly ||
                    options.openThrowsCopyWithListedOnly
                ) {
                    const standIn = { name: pathURI.split("/").pop() || "", isModified: () => false };
                    if (options.openThrowsCopyWithNameOnly || options.openThrowsCopyWithListedOnly) {
                        openDocuments.push(standIn);
                    }
                    if (options.openThrowsCopyWithNameOnly || options.openThrowsCopyWithActiveOnly) {
                        activeDoc = standIn;
                    }
                    throw new Error("copy open broke");
                }
                if (options.openThrowsWithPreexistingActiveAtCopyPath) {
                    staleDoc.pathURI = pathURI;
                    activeDoc = staleDoc;
                    throw new Error("copy open broke");
                }
                if (options.openReturnsPreexistingDocument) {
                    staleDoc.pathURI = pathURI;
                    activeDoc = staleDoc;
                    return;
                }
                openDocuments.push(copyDoc);
                activeDoc = copyDoc;
                if (options.documentsThrowAfterOpen) {
                    documentsThrowAfterOpenNow = true;
                }
                if (options.documentsInvalidAfterOpen) {
                    documentsInvalidAfterOpenNow = true;
                }
                if (options.openDocumentActivateError) {
                    throw new Error("copy open failed after activate");
                }
            },
        },
        FLfile: {
            uriToPlatformPath: (pathURI: string) => (pathURI ? `/tmp/${pathURI.split("/").at(-1)}` : ""),
            platformPathToURI: (platformPath: string) => `file://${platformPath}`,
            exists: (pathURI: string) => {
                if (options.existsThrowsAfterRemove && removeAttempts > 0) {
                    throw new Error("exists after remove failed");
                }
                if (options.existsUndefinedAfterRemove && removeAttempts > 0) {
                    return undefined;
                }
                if (options.existsUndefinedAfterSuccessfulRemove && copyPathURI && copyExists === false) {
                    return undefined;
                }
                if (options.existingFileAtCandidate && !copyPathURI && !existingCandidateFilePath) {
                    // The first candidate names a real FLA already on disk; it must not be written or removed.
                    existingCandidateFilePath = pathURI;
                }
                if (existingCandidateFilePath && pathURI === existingCandidateFilePath) {
                    return true;
                }
                if (options.candidateExistsUndefined && !copyPathURI) {
                    return undefined;
                }
                if (options.existsUndefinedAfterSave && copyPathURI && pathURI === copyPathURI) {
                    return undefined;
                }
                if (options.existingDocumentAtCandidate && !copyPathURI && !candidateCollisionPath) {
                    // The first candidate is free on disk but already open as a document: the
                    // exporter must see it during candidate selection and choose another name.
                    candidateCollisionPath = pathURI;
                    openDocuments.push({
                        name: "existing-candidate.fla",
                        pathURI,
                        isModified: () => false,
                        close: () => {
                            existingClosed++;
                        },
                    });
                    return false;
                }
                if (options.candidateExistsError && !copyPathURI) {
                    throw new Error("candidate exists failed");
                }
                if (options.cleanupError && copyEvents.includes(`open:${copyPathURI}`)) {
                    throw new Error("cleanup failure");
                }
                return pathURI === copyPathURI && copyExists;
            },
            remove: (pathURI: string) => {
                copyEvents.push(`remove:${pathURI}`);
                removeAttempts++;
                if (options.removeAlwaysThrows) {
                    throw new Error(removeAttempts === 1 ? "first remove broke" : "remove broke again");
                }
                if (options.removeReturnsFalse) {
                    return false;
                }
                if (options.removeThrowsOnce && !removeThrewOnce) {
                    removeThrewOnce = true;
                    throw new Error("first remove broke");
                }
                if (Object.hasOwn(options, "removeThrowsOnceValue") && !removeThrewOnce) {
                    removeThrewOnce = true;
                    throw options.removeThrowsOnceValue;
                }
                if (options.removeDeletesThenThrowsOnce && !removeDeletedThenThrew) {
                    removeDeletedThenThrew = true;
                    if (pathURI === copyPathURI) {
                        copyExists = false;
                    }
                    throw new Error("first remove broke");
                }
                if (Object.hasOwn(options, "removeDeletesThenThrowsOnceValue") && !removeDeletedThenThrew) {
                    removeDeletedThenThrew = true;
                    if (pathURI === copyPathURI) {
                        copyExists = false;
                    }
                    throw options.removeDeletesThenThrowsOnceValue;
                }
                if (pathURI === copyPathURI) {
                    copyExists = false;
                }
                return true;
            },
        },
        __allowUnsaved: options.allowUnsaved ?? false,
        __startFrame: options.startFrame ?? null,
        __endFrame: options.endFrame ?? null,
        __copyDir: options.copyDir ?? "/var/tmp",
    });
    let result: unknown;
    let error: unknown;
    try {
        result = JSON.parse(String(runInContext(source, context)));
    } catch (caught) {
        error = caught;
    }
    return {
        result,
        error,
        context,
        timeline,
        editedItems,
        originalDoc: doc,
        copyEvents,
        convertCalls,
        activeDoc: () => activeDoc,
        foreignDoc,
        foreignCloseCount: () => foreignClosed,
        preexistingCloseCount: () => preexistingClosed,
        existingCloseCount: () => existingClosed,
        snapshotDocCloseCount: () => snapshotDocClosed,
        candidateCollisionPath,
        existingCandidateFilePath,
        modifiedCallCount: () => modifiedCallCount,
        removeAttemptCount: () => removeAttempts,
        originalItemSelection: (name: string) => symbolTimelines.get(name)?.timeline.getSelectedFrames() ?? [],
        copyItemSelection: (name: string) => copySymbolTimelines.get(name)?.timeline.getSelectedFrames() ?? [],
        stageItemBindings: () => ({
            copyRebound: copyStageTimeline ? stageItemsBoundTo(copyStageTimeline.layers, copySymbolTimelines) : false,
            originalIntact: stageItemsBoundTo(timeline.layers, symbolTimelines),
        }),
    };
}
